import axios from 'axios';

export interface CompanyDomain {
  companyName: string;
  url: string;
  phone?: string;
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

export const discoverCompanies = async (niche: string, country: string): Promise<CompanyDomain[]> => {
  const serpApiKey = process.env.SERP_API_KEY;
  if (!serpApiKey) {
    throw new Error("No SERP_API_KEY found.");
  }

  const localQuery = `Shopify OR WooCommerce ${niche} company headquarters in ${country}`;
  const organicQuery = `${niche} site:myshopify.com ${country}`;

  try {
    const [localResponse, organicResponse] = await Promise.all([
      axios.get('https://serpapi.com/search.json', {
        params: { engine: 'google_local', q: localQuery, location: country, num: 20, api_key: serpApiKey }
      }).catch(e => { console.error("Local search failed", e.message); return { data: { local_results: [] } }; }),
      
      axios.get('https://serpapi.com/search.json', {
        params: { engine: 'google', q: organicQuery, location: country, num: 20, api_key: serpApiKey }
      }).catch(e => { console.error("Organic search failed", e.message); return { data: { organic_results: [] } }; })
    ]);

    const results: CompanyDomain[] = [];
    const seenDomains = new Set<string>();

    const extractDomain = (urlStr: string) => {
      try {
        return new URL(urlStr).hostname.replace('www.', '');
      } catch {
        return null;
      }
    };

    // 1. Process Local Results (Brick & Mortar)
    const localResults = localResponse.data.local_results || [];
    for (const hit of localResults) {
      if (hit.title && hit.links && hit.links.website) {
        if (!hit.links.website.includes('justdial.com') && !hit.links.website.includes('indiamart.com')) {
          const domain = extractDomain(hit.links.website);
          if (domain && !seenDomains.has(domain)) {
            seenDomains.add(domain);
            results.push({
              companyName: hit.title,
              url: hit.links.website,
              phone: hit.phone
            });
          }
        }
      }
    }

    // 2. Process Organic Results (Pure-play Online D2C)
    const organicResults = organicResponse.data.organic_results || [];
    const invalidAggregators = ['justdial.com', 'indiamart.com', 'amazon.', 'flipkart.', 'linkedin.com', 'facebook.com', 'instagram.com', 'medium.com'];
    
    for (const hit of organicResults) {
      if (hit.title && hit.link) {
        const isAggregator = invalidAggregators.some(agg => hit.link.includes(agg));
        if (!isAggregator) {
          const domain = extractDomain(hit.link);
          if (domain && !seenDomains.has(domain)) {
            seenDomains.add(domain);
            
            // Clean up title (remove " - Home" or " | Official Site")
            const cleanTitle = hit.title.split(' - ')[0].split(' | ')[0].trim();
            
            results.push({
              companyName: cleanTitle,
              url: hit.link
            });
          }
        }
      }
    }

    return results;
  } catch (error: any) {
    console.error("Error fetching Discovery data:", error.message);
    return [];
  }
};
