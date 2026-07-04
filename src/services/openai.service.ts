import axios from 'axios';
import { CompanyIntelligenceSchema, CompanyIntelligence } from '../lib/schema';

export const analyzeCompany = async (
  companyName: string,
  website: string,
  summaryJson: string,
  techStack: string[]
): Promise<CompanyIntelligence> => {
  const apiKey = process.env.OPENAI_API_KEY;
  const baseUrl = process.env.OPENAI_BASE_URL;
  const version = process.env.OPEN_AI_VERSION;
  const deployment = process.env.OPEN_AI_DEPLOYMENT;

  if (!apiKey || !baseUrl || !version || !deployment) {
    throw new Error('Azure OpenAI credentials are missing in .env');
  }

  const prompt = `
You are an expert Lead Intelligence Analyst for an AI SDR platform.
Analyze the structured summary and tech stack for the company "${companyName}" (${website}).

Extract and infer all required data to match this EXACT JSON structure:
{
  "industry": "string",
  "country": "string or null",
  "state": "string or null",
  "headquartersLocation": "string or null",
  "revenueEstimate": "Under $100K" | "$100K - $1M" | "$1M - $10M" | "$10M+",
  "employeeCount": "1-10" | "11-50" | "51-200" | "201-500" | "500+",
  "companySize": "Startup" | "Small Business" | "Mid-Market" | "Enterprise",
  "techStack": ["string"],
  "marketingChannels": ["string"],
  "currentCRM": "string or null",
  "currentAgency": "string or null",
  "leadSource": "Google Search",
  "status": "Enriched",
  "companyDescription": "string (max 1000 words)",
  "contactEmail": "string (valid email) or null",
  "contactPhone": "string or null",
  "contacts": [
    {
      "contactName": "string",
      "designation": "string",
      "contactType": "Founder" | "Co-Founder" | "CEO" | "Head of Growth" | "Marketing Lead" | "Growth Manager" | "Marketing Manager" | "Employee",
      "linkedInUrl": "string (valid URL) or null",
      "publicEmail": "string (valid email) or null",
      "publicPhoneNumber": "string or null",
      "sourceUrl": "string (valid URL) or null",
      "confidenceScore": number (0-100)
    }
  ],
  "hasMetaAds": boolean,
  "revenuePotential": number (0-25),
  "marketingMaturity": number (0-25),
  "aiOpportunity": number (0-25),
  "strategicFit": number (0-25),
  "totalScore": number (0-100),
  "triggers": ["string"]
}

RULES:
- Return ONLY valid JSON matching the exact keys and types above.
- Tech Stack detected separately: ${techStack.join(', ') || 'None detected'}. Combine this with your analysis.
- Discover all key decision makers from the text (Founder, CEO, Marketing Lead). Do NOT fabricate contacts.
- EXTRACT CONTACT INFO: Look deeply for any publicEmail, publicPhoneNumber, or linkedInUrl for each decision maker and the general company.
- EMPTY CONTACTS: If you cannot find any specific decision makers in the text, you MUST return an empty array for contacts: []. Do NOT return objects with null for contactName or designation.
- Do NOT fabricate Revenue or Employee counts. Estimate based on context.
- Output MUST be valid JSON without any markdown code blocks (e.g. no \`\`\`json).
- STRICT NEGATIVE SCORING: If the company is a Digital Agency, Marketing Agency, Blog, Community, Directory, or B2B SaaS, YOU MUST SET \`totalScore\` and \`strategicFit\` to 0. This pipeline is ONLY for pure-play eCommerce D2C/B2C product brands.
- AGE FILTER: If the website content implies or states that the company was founded, established, or launched AFTER the year 2024 (e.g. 2025 or 2026), YOU MUST SET \`totalScore\` and \`strategicFit\` to 0 to automatically discard it.

Scraped Structured Summary:
${summaryJson}
`;

  // Construct the Azure OpenAI endpoint
  // baseUrl usually ends with a slash, e.g. "https://my-resource.openai.azure.com/"
  const cleanBaseUrl = baseUrl.endsWith('/') ? baseUrl.slice(0, -1) : baseUrl;
  const endpoint = `${cleanBaseUrl}/openai/deployments/${deployment}/chat/completions?api-version=${version}`;

  const requestBody = {
    messages: [
      { role: "system", content: "You are a JSON-only data extraction bot. Always return valid JSON matching the requested schema." },
      { role: "user", content: prompt }
    ],
    temperature: 0.2,
    max_tokens: parseInt(process.env.MAX_TOKENS || "4096", 10),
    response_format: { type: "json_object" }
  };

  const runWithRetry = async (retries = 3): Promise<CompanyIntelligence> => {
    for (let attempt = 1; attempt <= retries; attempt++) {
      try {
        const response = await axios.post(endpoint, requestBody, {
          headers: {
            'api-key': apiKey,
            'Content-Type': 'application/json'
          }
        });

        const rawContent = response.data.choices[0].message.content;
        const cleanContent = rawContent.replace(/^```json\n?/, '').replace(/\n?```$/, '').trim();
        const parsedJson = JSON.parse(cleanContent);

        return CompanyIntelligenceSchema.parse(parsedJson);
      } catch (error: any) {
        const isRateLimit = error.response?.status === 429 || error.message.includes('429');
        if (isRateLimit && attempt < retries) {
          const waitTime = attempt * 5000; // Azure limits are usually much more forgiving, but wait just in case
          console.warn(`[Azure OpenAI] Rate limit hit. Waiting ${waitTime/1000}s before retry ${attempt}/${retries}...`);
          await new Promise(resolve => setTimeout(resolve, waitTime));
        } else {
          console.error("Azure OpenAI Error:", error.response?.data || error.message);
          throw new Error(`OpenAI Analysis Failed: ${error.message}`);
        }
      }
    }
    throw new Error("Max retries exceeded");
  };

  return await runWithRetry();
};
