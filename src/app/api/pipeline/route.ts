import { NextRequest } from 'next/server';
import { generateSubNiches } from '@/services/queryGenerator';
import { searchCompanyDomains, discoverCompanies } from '@/services/serpApiService';
import { crawlCompany } from '@/services/crawler';
import { detectTechStack } from '@/services/techDetector';
import { analyzeCompany } from '@/services/openai.service';
import { enrichDecisionMakers } from '@/services/decisionMaker';
import { initializeSheets, getExistingWebsites, appendCompanyToSheet, appendContactsToSheet } from '@/services/googleSheets.service';
import { createPipelineLogger } from '@/services/logger';

export const dynamic = 'force-dynamic';

const runConcurrent = async <T, R>(items: T[], concurrency: number, fn: (item: T, index: number) => Promise<R>): Promise<R[]> => {
  const results: R[] = new Array(items.length);
  const executing = new Set<Promise<void>>();

  for (const [index, item] of items.entries()) {
    const p = Promise.resolve().then(async () => {
      results[index] = await fn(item, index);
    });

    const promise = p.finally(() => executing.delete(promise));
    executing.add(promise);

    if (executing.size >= concurrency) {
      await Promise.race(executing);
    }
  }

  await Promise.all(executing);
  return results;
};

export async function POST(req: NextRequest) {
  try {
    const { niche, country } = await req.json();

    if (!niche || !country) {
      return new Response("Invalid request, expected niche and country", { status: 400 });
    }

    const encoder = new TextEncoder();
    
    const stream = new ReadableStream({
      async start(controller) {
        const runId = `pipeline-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
        const logger = await createPipelineLogger(runId);

        const sendEvent = (event: string, data: any) => {
          try {
            controller.enqueue(encoder.encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`));
          } catch (e) {
            // Client likely disconnected, ignore enqueue errors
          }

          void logger.append('info', `event:${event}`, data).catch(() => null);
        };

        try {
          sendEvent('log', { message: `Saving pipeline logs to ${logger.filePath}` });
          sendEvent('log', { message: 'Initializing Google Sheets CRM...' });
          await initializeSheets();
          const existingWebsites = await getExistingWebsites();
          sendEvent('log', { message: `Loaded ${existingWebsites.size} existing websites from CRM to prevent duplicates.` });

          // PHASE 1: Discovery (Matrix Architecture)
          sendEvent('log', { message: `Generating Matrix of sub-niches for ${niche}...` });
          sendEvent('progress', { percent: 5, message: 'Expanding Niche...' });
          
          const subNiches = await generateSubNiches(niche, country);
          sendEvent('log', { message: `Generated ${subNiches.length} unique sub-niches: ${subNiches.join(', ')}` });
          
          sendEvent('log', { message: `Discovering physical and digital businesses across all sub-niches in ${country}...` });
          sendEvent('progress', { percent: 10, message: 'Running Hybrid Discovery Engine...' });
          
          let rawLeads = await discoverCompanies(subNiches, country);
          
          // FILTER DUPLICATES AGAINST GOOGLE SHEETS
          const originalCount = rawLeads.length;
          rawLeads = rawLeads.filter(lead => {
            if (!lead.url) return false;
            const cleanUrl = lead.url.replace(/^(?:https?:\/\/)?(?:www\.)?/i, "").split('/')[0].toLowerCase();
            return !existingWebsites.has(cleanUrl);
          });
          const duplicatesDropped = originalCount - rawLeads.length;
          
          if (duplicatesDropped > 0) {
            sendEvent('log', { message: `♻️ Dropped ${duplicatesDropped} duplicates that already exist in your Google Sheet CRM.` });
          }

          // Scale to 500 leads
          rawLeads = rawLeads.slice(0, 500);
          
          sendEvent('log', { message: `Discovered ${rawLeads.length} unique businesses with websites!` });
          sendEvent('progress', { percent: 25, message: 'Websites Found...' });
          
          sendEvent('raw_leads_found', { count: rawLeads.length });

          // PHASE 2: Enrichment
          const totalLeads = rawLeads.length;
          const pipelineConcurrency = Math.max(1, Number(process.env.PIPELINE_CONCURRENCY || 2));

          await runConcurrent(rawLeads, pipelineConcurrency, async (lead, i) => {
            const { companyName, url: website, phone } = lead;
            const baseProgress = 25 + ((i / totalLeads) * 75);

            try {
              sendEvent('log', { message: `Detecting Tech Stack for ${companyName}...` });
              sendEvent('progress', { percent: baseProgress, message: `Detecting Tech Stack...` });
              const { stack: techStack, finalUrl } = await detectTechStack(website);

              const resolvedWebsite = finalUrl || website;
              const isEcom = techStack.includes('Shopify') || techStack.includes('WooCommerce');

              if (!isEcom) {
                sendEvent('log', { message: `Skipping ${companyName} - Not on Shopify/WooCommerce (Found: ${techStack.join(', ') || 'none'})` });
                return;
              }

              sendEvent('log', { message: `Crawling ${companyName} (${resolvedWebsite})...` });
              sendEvent('progress', { percent: baseProgress + 1, message: `Crawling ${companyName}...` });
              const text = await crawlCompany(resolvedWebsite);

              let summaryText = text;
              if (phone) {
                try {
                  const summary = JSON.parse(text);
                  if (!summary.contactInfo.includes(phone)) {
                    summary.contactInfo.push(phone);
                    summaryText = JSON.stringify(summary, null, 2).slice(0, 15000);
                  }
                } catch (e) {
                  summaryText += `\nPhone (Google Maps): ${phone}`;
                }
              }

              sendEvent('log', { message: `AI analyzing ${companyName}...` });
              sendEvent('progress', { percent: baseProgress + 2, message: `AI Analysis running...` });
              const aiData = await analyzeCompany(companyName, resolvedWebsite, summaryText, techStack);

              if (aiData.totalScore === 0) {
                sendEvent('log', { message: `❌ Dropping ${companyName} - Detected as Blog/Agency/Non-eCommerce (Score 0)` });
                return;
              }

              sendEvent('log', { message: `Finding Decision Makers for ${companyName}...` });
              sendEvent('progress', { percent: baseProgress + 3, message: `Enriching Contacts...` });
              const finalContacts = await enrichDecisionMakers(companyName, resolvedWebsite, aiData.contacts);

              const finalLead = {
                companyName,
                website: resolvedWebsite,
                ...aiData,
                contacts: finalContacts
              };

              await appendCompanyToSheet(finalLead, niche, country);
              await appendContactsToSheet(companyName, resolvedWebsite, finalContacts);

              sendEvent('log', { message: `✅ Successfully enriched ${companyName} and saved to Google Sheets! Total Score: ${finalLead.totalScore}/100` });
              sendEvent('lead_complete', { lead: finalLead, index: i });
            } catch (leadError: any) {
              console.error(`Error enriching ${companyName}:`, leadError);
              void logger.append('error', 'Lead processing failed', {
                companyName,
                website: resolvedWebsite,
                message: leadError?.message,
                stack: leadError?.stack
              }).catch(() => null);
              sendEvent('log', { message: `Failed to process ${companyName}. Skipping... (${leadError.message})` });
            }
          });

          sendEvent('progress', { percent: 100, message: 'Complete!' });
          sendEvent('log', { message: 'Pipeline finished successfully.' });
          sendEvent('done', { message: 'All leads processed' });
        } catch (error: any) {
          console.error("Pipeline error:", error);
          void logger.append('error', 'Pipeline error', { message: error?.message, stack: error?.stack }).catch(() => null);
          sendEvent('error', { message: error.message || 'Internal server error' });
        } finally {
          try { controller.close(); } catch (e) {}
        }
      }
    });

    return new Response(stream, {
      headers: {
        'Content-Type': 'text/event-stream',
        'Cache-Control': 'no-cache',
        'Connection': 'keep-alive',
      },
    });
  } catch (err: any) {
    return new Response("Internal error", { status: 500 });
  }
}
