import { google } from 'googleapis';
import { CompanyIntelligence, EnrichedContact } from '@/lib/schema';

const getAuth = () => {
  const clientEmail = process.env.GOOGLE_CLIENT_EMAIL;
  let privateKey = process.env.GOOGLE_PRIVATE_KEY;

  if (!clientEmail || !privateKey) {
    throw new Error("Missing Google credentials in .env");
  }

  // Handle potential escaping issues in the private key string
  privateKey = privateKey.replace(/\\n/g, '\n');

  return new google.auth.GoogleAuth({
    credentials: {
      client_email: clientEmail,
      private_key: privateKey,
    },
    scopes: ['https://www.googleapis.com/auth/spreadsheets']
  });
};

export const initializeSheets = async () => {
  const auth = getAuth();
  const sheets = google.sheets({ version: 'v4', auth });
  const companiesSheetId = process.env.COMPANIES_SHEET_ID;
  const contactsSheetId = process.env.CONTACTS_SHEET_ID;

  if (!companiesSheetId || !contactsSheetId) return;

  try {
    // Check Companies headers
    const compRes = await sheets.spreadsheets.values.get({
      spreadsheetId: companiesSheetId,
      range: 'Sheet1!A1:A1'
    }).catch(() => null);

    if (!compRes || !compRes.data.values || compRes.data.values.length === 0) {
      await sheets.spreadsheets.values.update({
        spreadsheetId: companiesSheetId,
        range: 'Sheet1!A1:X1',
        valueInputOption: 'USER_ENTERED',
        requestBody: {
          values: [[
            'Company Name', 'Website', 'Industry', 'Country', 'State / Region', 
            'Revenue Estimate', 'Employee Count', 'Company Size', 'Tech Stack', 
            'Current Marketing Channels', 'Current CRM', 'Current Agency', 'Lead Source', 
            'Status', 'Headquarters Location', 'Contact Email', 'Contact Phone', 
            'Has Meta Ads', 'Revenue Potential Score', 'Marketing Maturity Score', 
            'AI Opportunity Score', 'Strategic Fit Score', 'Total Score', 'Trigger Events'
          ]]
        }
      });
    }

    // Check Contacts headers
    const contRes = await sheets.spreadsheets.values.get({
      spreadsheetId: contactsSheetId,
      range: 'Sheet1!A1:A1'
    }).catch(() => null);

    if (!contRes || !contRes.data.values || contRes.data.values.length === 0) {
      await sheets.spreadsheets.values.update({
        spreadsheetId: contactsSheetId,
        range: 'Sheet1!A1:J1',
        valueInputOption: 'USER_ENTERED',
        requestBody: {
          values: [['Company Name', 'Website', 'Contact Name', 'Designation', 'Contact Type', 'LinkedIn URL', 'Public Email', 'Public Phone Number', 'Source URL', 'Confidence Score']]
        }
      });
    }
  } catch (err: any) {
    console.error("Failed to initialize Google Sheets headers:", err.message);
  }
};

export const getExistingWebsites = async (): Promise<Set<string>> => {
  const auth = getAuth();
  const sheets = google.sheets({ version: 'v4', auth });
  const companiesSheetId = process.env.COMPANIES_SHEET_ID;

  if (!companiesSheetId) return new Set();

  try {
    // Website is in column B
    const response = await sheets.spreadsheets.values.get({
      spreadsheetId: companiesSheetId,
      range: 'Sheet1!B:B',
    });

    const rows = response.data.values;
    if (!rows || rows.length === 0) return new Set();

    const websites = new Set<string>();
    rows.forEach((row, idx) => {
      if (idx > 0 && row[0]) { // Skip header
        let cleanUrl = row[0].replace(/^(?:https?:\/\/)?(?:www\.)?/i, "").split('/')[0].toLowerCase();
        websites.add(cleanUrl);
      }
    });

    return websites;
  } catch (error: any) {
    console.error("Failed to read existing websites from Google Sheets:", error.message);
    return new Set(); // Fail gracefully, don't block pipeline
  }
};

export const appendCompanyToSheet = async (lead: any, niche: string, country: string) => {
  const auth = getAuth();
  const sheets = google.sheets({ version: 'v4', auth });
  const companiesSheetId = process.env.COMPANIES_SHEET_ID;

  if (!companiesSheetId) return;

  const row = [
    lead.companyName,
    lead.website,
    lead.industry || '',
    country || '',
    lead.state || '',
    lead.revenueEstimate || '',
    lead.employeeCount || '',
    lead.companySize || '',
    lead.techStack ? lead.techStack.join(', ') : '',
    lead.marketingChannels ? lead.marketingChannels.join(', ') : '',
    lead.currentCRM || '',
    lead.currentAgency || '',
    lead.leadSource || 'Discovery Engine',
    lead.status || 'Enriched',
    lead.headquartersLocation || '',
    lead.contactEmail || '',
    lead.contactPhone || '',
    lead.hasMetaAds ? 'Yes' : 'No',
    lead.revenuePotential?.toString() || '',
    lead.marketingMaturity?.toString() || '',
    lead.aiOpportunity?.toString() || '',
    lead.strategicFit?.toString() || '',
    lead.totalScore?.toString() || '',
    lead.triggers ? lead.triggers.join(', ') : ''
  ];

  try {
    await sheets.spreadsheets.values.append({
      spreadsheetId: companiesSheetId,
      range: 'Sheet1!A:X',
      valueInputOption: 'USER_ENTERED',
      insertDataOption: 'INSERT_ROWS',
      requestBody: { values: [row] }
    });
  } catch (error: any) {
    console.error(`Failed to append company ${lead.companyName} to Google Sheets:`, error.message);
  }
};

export const appendContactsToSheet = async (companyName: string, domain: string, contacts: EnrichedContact[]) => {
  if (!contacts || contacts.length === 0) return;
  
  const auth = getAuth();
  const sheets = google.sheets({ version: 'v4', auth });
  const contactsSheetId = process.env.CONTACTS_SHEET_ID;

  if (!contactsSheetId) return;

  const rows = contacts.map(c => [
    companyName,
    domain,
    c.contactName,
    c.designation,
    c.contactType,
    c.linkedInUrl || '',
    c.publicEmail || '',
    c.publicPhoneNumber || '',
    c.sourceUrl || '',
    c.confidenceScore?.toString() || ''
  ]);

  try {
    await sheets.spreadsheets.values.append({
      spreadsheetId: contactsSheetId,
      range: 'Sheet1!A:J',
      valueInputOption: 'USER_ENTERED',
      insertDataOption: 'INSERT_ROWS',
      requestBody: { values: rows }
    });
  } catch (error: any) {
    console.error(`Failed to append contacts for ${companyName} to Google Sheets:`, error.message);
  }
};
