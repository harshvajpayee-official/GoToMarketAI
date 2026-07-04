import { NextRequest } from 'next/server';
import { generateSubNiches } from '@/services/queryGenerator';
import { searchCompanyDomains, discoverCompanies } from '@/services/serpApiService';
import { crawlCompany } from '@/services/crawler';
import { detectTechStack } from '@/services/techDetector';
import { analyzeCompany } from '@/services/openai.service';
import { enrichDecisionMakers } from '@/services/decisionMaker';
import { initializeSheets, getExistingWebsites, appendCompanyToSheet, appendContactsToSheet } from '@/services/googleSheets.service';

export const dynamic = 'force-dynamic';

export async function POST(req: NextRequest) {
  try {
    const { niche, country } = await req.json();

    if (!niche || !country) {
      return new Response("Invalid request, expected niche and country", { status: 400 });
    }

    const encoder = new TextEncoder();
    
    const stream = new ReadableStream({
      async start(controller) {
        const sendEvent = (event: string, data: any) => {
          try {
            controller.enqueue(encoder.encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`));
          } catch (e) {
            // Client likely disconnected, ignore enqueue errors
          }
        };

        try {
          // INITIALIZE GOOGLE SHEETS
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
          
          for (let i = 0; i < totalLeads; i++) {
            const { companyName, url: website } = rawLeads[i];
            const baseProgress = 25 + ((i / totalLeads) * 75);
            
            try {
              sendEvent('log', { message: `Detecting Tech Stack for ${companyName}...` });
              sendEvent('progress', { percent: baseProgress, message: `Detecting Tech Stack...` });
              const { stack: techStack, finalUrl } = await detectTechStack(website);
              
              // If the site redirected (e.g., from brand.myshopify.com to brand.com), update our website variable
              const resolvedWebsite = finalUrl || website;

              // Filter out non-eCommerce platforms BEFORE running the expensive web crawler
              const isEcom = techStack.includes('Shopify') || techStack.includes('WooCommerce');
              if (!isEcom) {
                sendEvent('log', { message: `Skipping ${companyName} - Not on Shopify/WooCommerce (Found: ${techStack.join(', ') || 'none'})` });
                continue;
              }

              sendEvent('log', { message: `Crawling ${companyName} (${resolvedWebsite})...` });
              sendEvent('progress', { percent: baseProgress + 1, message: `Crawling ${companyName}...` });
              const text = await crawlCompany(resolvedWebsite);
              
              // Inject phone number from Google Maps if available
              let summaryText = text;
              if (rawLeads[i].phone) {
                try {
                  const summary = JSON.parse(text);
                  if (!summary.contactInfo.includes(rawLeads[i].phone)) {
                    summary.contactInfo.push(rawLeads[i].phone);
                    summaryText = JSON.stringify(summary, null, 2).slice(0, 15000);
                  }
                } catch (e) {
                  summaryText += `\nPhone (Google Maps): ${rawLeads[i].phone}`;
                }
              }

              sendEvent('log', { message: `AI analyzing ${companyName}...` });
              sendEvent('progress', { percent: baseProgress + 2, message: `AI Analysis running...` });
              const aiData = await analyzeCompany(companyName, resolvedWebsite, summaryText, techStack);
              
              if (aiData.totalScore === 0) {
                sendEvent('log', { message: `❌ Dropping ${companyName} - Detected as Blog/Agency/Non-eCommerce (Score 0)` });
                continue;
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

              // PUSH TO GOOGLE SHEETS
              await appendCompanyToSheet(finalLead, niche, country);
              await appendContactsToSheet(companyName, resolvedWebsite, finalContacts);

              sendEvent('log', { message: `✅ Successfully enriched ${companyName} and saved to Google Sheets! Total Score: ${finalLead.totalScore}/100` });
              sendEvent('lead_complete', { lead: finalLead, index: i });
            } catch (leadError: any) {
              console.error(`Error enriching ${companyName}:`, leadError);
              sendEvent('log', { message: `Failed to process ${companyName}. Skipping... (${leadError.message})` });
              // Continue to the next lead instead of crashing the pipeline
              continue;
            }
          }

          sendEvent('progress', { percent: 100, message: 'Complete!' });
          sendEvent('log', { message: 'Pipeline finished successfully.' });
          sendEvent('done', { message: 'All leads processed' });
        } catch (error: any) {
          console.error("Pipeline error:", error);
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
