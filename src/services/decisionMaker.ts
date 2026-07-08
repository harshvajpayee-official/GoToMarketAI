import axios from 'axios';
import { ContactIntelligence } from '../lib/schema';

// Helper to guess corporate email
const guessEmail = (name: string, domain: string): string => {
  const cleanName = name.trim().toLowerCase().replace(/[^a-z\s]/g, '');
  const parts = cleanName.split(/\s+/);
  if (parts.length === 1) return `${parts[0]}@${domain} (Probable)`;
  return `${parts[0]}@${domain} (Probable)`; // The most common for small startups
};

export const enrichDecisionMakers = async (
  companyName: string, 
  website: string,
  contacts: ContactIntelligence[]
): Promise<ContactIntelligence[]> => {
  const hunterApiKey = process.env.HUNTER_API_KEY;
  if (!hunterApiKey) {
    console.warn("HUNTER_API_KEY not found. Skipping Hunter.io enrichment.");
    return contacts;
  }

  const enrichedContacts = [...contacts];
  let domain = '';
  try {
    domain = new URL(website).hostname.replace('www.', '');
  } catch {
    domain = website.replace('https://', '').replace('http://', '').split('/')[0].replace('www.', '');
  }

  try {
    // Call Hunter.io Domain Search API
    const response = await axios.get('https://api.hunter.io/v2/domain-search', {
      params: {
        domain: domain,
        api_key: hunterApiKey,
        limit: 10
      }
    });

    const emails = response.data?.data?.emails;
    if (emails && Array.isArray(emails)) {
      for (const person of emails) {
        if (!person.position || !person.first_name) continue;
        
        const role = person.position.toLowerCase();
        // Strictly filter for Executive / C-Suite roles
        const isLeader = role.includes('founder') || 
                         role.includes('ceo') || 
                         role.includes('owner') || 
                         role.includes('president');

        if (isLeader) {
          const fullName = `${person.first_name} ${person.last_name || ''}`.trim();
          
          // Check if this contact is already in our list (from crawler/AI)
          const exists = enrichedContacts.some(c => c.contactName && c.contactName.includes(person.first_name));
          
          if (!exists) {
            enrichedContacts.push({
              contactName: fullName,
              designation: person.position,
              contactType: role.includes('co-founder') ? 'Co-Founder' : 'Founder',
              linkedInUrl: person.linkedin || null,
              publicEmail: person.value, // Verified email from Hunter!
              publicPhoneNumber: person.phone_number || null,
              sourceUrl: 'Hunter.io',
              confidenceScore: person.confidence || 90 // Use Hunter's confidence score
            });
          } else {
            // If exists, enrich the existing contact with Hunter's verified email
            const existingContact = enrichedContacts.find(c => c.contactName && c.contactName.includes(person.first_name));
            if (existingContact) {
              if (!existingContact.publicEmail) existingContact.publicEmail = person.value;
              if (!existingContact.linkedInUrl && person.linkedin) existingContact.linkedInUrl = person.linkedin;
              existingContact.confidenceScore = Math.max(existingContact.confidenceScore, person.confidence || 90);
            }
          }
        }
      }
    }
  } catch (err: any) {
    console.error(`Failed to scrape leaders for ${companyName} via Hunter.io:`, err.message);
  }

  // 1. Fallback: If no verified emails/founders were found by Hunter, do a broad Serper.dev search
  const hasVerifiedEmails = enrichedContacts.some(c => c.publicEmail && !c.publicEmail.includes('(Probable)'));

  const serperApiKey = process.env.SERPER_API_KEY;
  if (!hasVerifiedEmails && serperApiKey) {
    try {
      const employeeQuery = `site:linkedin.com/in/ "${companyName}" ("Founder" OR "CEO" OR "Co-Founder")`;
      const response = await axios.post('https://google.serper.dev/search', {
        q: employeeQuery, num: 3
      }, { headers: { 'X-API-KEY': serperApiKey, 'Content-Type': 'application/json' } });

      const organicResults = response.data.organic;
      if (organicResults) {
        for (const hit of organicResults) {
          if (hit.title && hit.link && hit.link.includes('linkedin.com/in/')) {
            const titleParts = hit.title.split(' - ');
            if (titleParts.length >= 2) {
              const name = titleParts[0].trim();
              const role = titleParts[1].trim();
              const roleLower = role.toLowerCase();
              const snippetLower = (hit.snippet || '').toLowerCase();
              const isLeader = roleLower.includes('founder') || roleLower.includes('ceo');
              
              const domainBase = domain.split('.')[0].toLowerCase();
              const companyBaseName = companyName.toLowerCase().replace(/,?\\s*(inc\\.|llc|ltd|corp|corporation)\\s*$/i, '').trim();
              const firstWord = companyBaseName.split(' ')[0];
              
              // Prevent false positives: Ensure the profile actually belongs to the company
              const mentionsCompany = 
                roleLower.includes(domainBase) || 
                snippetLower.includes(domainBase) || 
                (firstWord.length > 3 && (roleLower.includes(firstWord) || snippetLower.includes(firstWord)));

              if (isLeader && mentionsCompany) {
                const exists = enrichedContacts.some(c => c.contactName && c.contactName.includes(name));
                if (!exists && !name.toLowerCase().includes('linkedin')) {
                  // Generate guessed email but explicitly tag it as Dorking
                  let guessed = guessEmail(name, domain);
                  guessed = guessed.replace('(Probable)', '(Guessed via Dorking)');

                  enrichedContacts.push({
                    contactName: name,
                    designation: role,
                    contactType: role.toLowerCase().includes('co-founder') ? 'Co-Founder' : 'Founder',
                    linkedInUrl: hit.link,
                    publicEmail: guessed, 
                    publicPhoneNumber: null,
                    sourceUrl: 'Serper.dev Dorking',
                    confidenceScore: 50
                  });
                }
              }
            }
          }
        }
      }
    } catch (err) {
      console.error(`Failed to do broad fallback scrape for ${companyName}`);
    }
  }

  // 2. Guess Email for any remaining AI-extracted contacts if Hunter missed them
  for (const contact of enrichedContacts) {
    if (!contact.publicEmail && contact.contactName && !contact.contactName.toLowerCase().includes('mock')) {
      contact.publicEmail = guessEmail(contact.contactName, domain);
    }
  }

  // 3. Final Deduplication Pass (Merge duplicate profiles of the same founder)
  const uniqueContacts: ContactIntelligence[] = [];
  
  for (const contact of enrichedContacts) {
    if (!contact.contactName) continue;
    
    const cleanName = contact.contactName.toLowerCase().replace(/[^a-z\\s]/g, '').trim();
    const firstName = cleanName.split(' ')[0];
    const lastName = cleanName.split(' ').pop();
    
    const isDuplicate = uniqueContacts.some(u => {
      const uClean = (u.contactName || '').toLowerCase().replace(/[^a-z\\s]/g, '').trim();
      const uFirst = uClean.split(' ')[0];
      const uLast = uClean.split(' ').pop();
      return (firstName === uFirst && lastName === uLast);
    });

    if (!isDuplicate) {
      uniqueContacts.push(contact);
    } else {
      // Merge missing high-value data into the existing profile
      const existing = uniqueContacts.find(u => {
        const uFirst = (u.contactName || '').toLowerCase().replace(/[^a-z\\s]/g, '').trim().split(' ')[0];
        return uFirst === firstName;
      });
      if (existing) {
        if (!existing.linkedInUrl && contact.linkedInUrl) existing.linkedInUrl = contact.linkedInUrl;
        if (!existing.publicEmail && contact.publicEmail) existing.publicEmail = contact.publicEmail;
        if (!existing.publicPhoneNumber && contact.publicPhoneNumber) existing.publicPhoneNumber = contact.publicPhoneNumber;
      }
    }
  }

  return uniqueContacts;
};
