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

export const discoverCompanies = async (subNiches: string[], country: string): Promise<CompanyDomain[]> => {
  const serperApiKey = process.env.SERPER_API_KEY;
  if (!serperApiKey) {
    throw new Error("No SERPER_API_KEY found.");
  }

  try {
    const apiCalls: (() => Promise<any>)[] = [];

    // Construct all 100 API calls (10 niches * 5 pages * 2 types)
    for (const niche of subNiches) {
      const localQuery = `Shopify OR WooCommerce ${niche} in ${country} powered by shopify" site:.com`;
      const organicQuery = `${niche} online store shop buy ${country}`;
      
      for (let page = 1; page <= 5; page++) {
        apiCalls.push(() => axios.post('https://google.serper.dev/places', {
          q: localQuery, gl: 'us', page: page
        }, { headers: { 'X-API-KEY': serperApiKey, 'Content-Type': 'application/json' } })
          .catch(e => { return { data: { places: [] }, type: 'local' }; }));

        apiCalls.push(() => axios.post('https://google.serper.dev/search', {
          q: organicQuery, gl: 'us', page: page
        }, { headers: { 'X-API-KEY': serperApiKey, 'Content-Type': 'application/json' } })
          .catch(e => { return { data: { organic: [] }, type: 'organic' }; }));
      }
    }

    const localResponses = [];
    const organicResponses = [];

    // Execute in batches of 5 concurrent requests to prevent 429 Rate Limits while maximizing speed
    const BATCH_SIZE = 5;
    for (let i = 0; i < apiCalls.length; i += BATCH_SIZE) {
      const batch = apiCalls.slice(i, i + BATCH_SIZE);
      const results = await Promise.all(batch.map(fn => fn()));
      
      // Sort responses into their respective arrays based on data shape
      for (const res of results) {
        if (res.data && res.data.places !== undefined) {
          localResponses.push(res);
        } else if (res.data && res.data.organic !== undefined) {
          organicResponses.push(res);
        }
      }
    }

    let allLocalResults: any[] = [];
    let allOrganicResults: any[] = [];

    localResponses.forEach(res => {
      if (res.data && res.data.places) {
        allLocalResults = allLocalResults.concat(res.data.places);
      }
    });

    organicResponses.forEach(res => {
      if (res.data && res.data.organic) {
        allOrganicResults = allOrganicResults.concat(res.data.organic);
      }
    });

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
    for (const hit of allLocalResults) {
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
    const invalidAggregators = ['justdial.com', 'indiamart.com', 'amazon.', 'flipkart.', 'linkedin.com', 'facebook.com', 'instagram.com', 'medium.com'];

    for (const hit of allOrganicResults) {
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
