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
  const serperApiKey = process.env.SERPER_API_KEY;
  if (!serperApiKey) {
    throw new Error("No SERPER_API_KEY found.");
  }

  const localQuery = `Shopify OR WooCommerce ${niche} company headquarters in ${country}`;
  // Serper.dev free tier blocks the word "shopify" in organic searches, so we cast a wider net
  // and rely on our TechDetector to filter out non-Shopify/WooCommerce sites later.
  const organicQuery = `${niche} D2C brands online store ${country}`;

  try {
    const [localResponse, organicResponse] = await Promise.all([
      axios.post('https://google.serper.dev/places', {
        q: localQuery, gl: 'us', num: 20
      }, { headers: { 'X-API-KEY': serperApiKey, 'Content-Type': 'application/json' } })
      .catch(e => { console.error("Local search failed", e.message); return { data: { places: [] } }; }),
      
      axios.post('https://google.serper.dev/search', {
        q: organicQuery, gl: 'us', num: 20
      }, { headers: { 'X-API-KEY': serperApiKey, 'Content-Type': 'application/json' } })
      .catch(e => { console.error("Organic search failed", e.message); return { data: { organic: [] } }; })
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
    const localResults = localResponse.data.places || [];
    for (const hit of localResults) {
      if (hit.title && hit.website) {
        if (!hit.website.includes('justdial.com') && !hit.website.includes('indiamart.com')) {
          const domain = extractDomain(hit.website);
          if (domain && !seenDomains.has(domain)) {
            seenDomains.add(domain);
            results.push({
              companyName: hit.title,
              url: hit.website,
              phone: hit.phoneNumber || null
            });
          }
        }
      }
    }

    // 2. Process Organic Results (Pure-play Online D2C)
    const organicResults = organicResponse.data.organic || [];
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
