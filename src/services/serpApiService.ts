import axios from 'axios';

export interface CompanyDomain {
  companyName: string;
  url: string;
}

export const searchCompanyDomains = async (companyNames: string[]): Promise<CompanyDomain[]> => {
  const serpApiKey = process.env.SERP_API_KEY;
  if (!serpApiKey) {
    throw new Error("No SERP_API_KEY found.");
  }

  const results: CompanyDomain[] = [];

  const promises = companyNames.map(async (companyName) => {
    try {
      const query = `${companyName} official website`;
      const response = await axios.get('https://serpapi.com/search.json', {
        params: {
          q: query,
          api_key: serpApiKey,
          num: 3,
        }
      });

      const organicResults = response.data.organic_results;
      if (organicResults && Array.isArray(organicResults) && organicResults.length > 0) {
        // Take the very first organic result as the official domain
        const firstHit = organicResults[0];
        if (firstHit.link) {
          return {
            companyName: companyName,
            url: firstHit.link
          };
        }
      }
    } catch (error: any) {
      console.error(`Error fetching domain for company: ${companyName}`, error.message);
    }
    return null;
  });

  const resolved = await Promise.all(promises);
  for (const r of resolved) {
    if (r) results.push(r);
  }

  return results;
};

export const searchGoogleLocal = async (niche: string, country: string): Promise<CompanyDomain[]> => {
  const serpApiKey = process.env.SERP_API_KEY;
  if (!serpApiKey) {
    throw new Error("No SERP_API_KEY found.");
  }

  const query = `${niche} company headquarters in ${country}`;
  try {
    const response = await axios.get('https://serpapi.com/search.json', {
      params: {
        engine: 'google_local',
        q: query,
        location: country,
        api_key: serpApiKey,
      }
    });

    const localResults = response.data.local_results || [];
    const results: CompanyDomain[] = [];

    for (const hit of localResults) {
      if (hit.title && hit.links && hit.links.website) {
        // Exclude generic aggregator sites that might sneak in
        if (!hit.links.website.includes('justdial.com') && !hit.links.website.includes('indiamart.com')) {
          results.push({
            companyName: hit.title,
            url: hit.links.website
          });
        }
      }
    }
    
    return results;
  } catch (error: any) {
    console.error("Error fetching Google Local data:", error.message);
    return [];
  }
};
