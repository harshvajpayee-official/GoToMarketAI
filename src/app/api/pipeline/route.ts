import { NextRequest } from 'next/server';
import { generateCompanyNames } from '@/services/queryGenerator';
import { searchCompanyDomains, searchGoogleLocal } from '@/services/serpApiService';
import { crawlCompany } from '@/services/crawler';
import { detectTechStack } from '@/services/techDetector';
import { analyzeCompany } from '@/services/gemini.service';
import { enrichDecisionMakers } from '@/services/decisionMaker';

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
          // PHASE 1: Discovery (Google Maps Local Mode)
          sendEvent('log', { message: `Searching Google Maps for ${niche} businesses in ${country}...` });
          sendEvent('progress', { percent: 10, message: 'Discovering Local Businesses...' });
          
          let rawLeads = await searchGoogleLocal(niche, country);
          
          // Limit to 5 for testing
          rawLeads = rawLeads.slice(0, 5);
          
          sendEvent('log', { message: `Discovered ${rawLeads.length} local businesses with websites!` });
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
              const techStack = await detectTechStack(website);
              
              // Filter out non-eCommerce platforms BEFORE running the expensive web crawler
              const isEcom = techStack.includes('Shopify') || techStack.includes('WooCommerce');
              if (!isEcom) {
                sendEvent('log', { message: `Skipping ${companyName} - Not on Shopify/WooCommerce (Found: ${techStack.join(', ') || 'none'})` });
                continue;
              }

              sendEvent('log', { message: `Crawling ${companyName} (${website})...` });
              sendEvent('progress', { percent: baseProgress + 1, message: `Crawling ${companyName}...` });
              const text = await crawlCompany(website);
              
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
              const aiData = await analyzeCompany(companyName, website, summaryText, techStack);
              
              sendEvent('log', { message: `Finding Decision Makers for ${companyName}...` });
              sendEvent('progress', { percent: baseProgress + 3, message: `Enriching Contacts...` });
              const finalContacts = await enrichDecisionMakers(companyName, website, aiData.contacts);
              
              const finalLead = {
                companyName,
                website,
                ...aiData,
                contacts: finalContacts
              };

              sendEvent('log', { message: `Successfully enriched ${companyName}! Total Score: ${finalLead.totalScore}/100` });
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
