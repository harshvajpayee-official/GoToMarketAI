import axios from 'axios';

export const generateSubNiches = async (niche: string, country: string): Promise<string[]> => {
  const apiKey = process.env.OPENAI_API_KEY;
  const baseUrl = process.env.OPENAI_BASE_URL;
  const apiVersion = process.env.OPEN_AI_VERSION;
  const deployment = process.env.OPEN_AI_DEPLOYMENT;

  if (!apiKey || !baseUrl || !apiVersion || !deployment) {
    console.warn("Azure OpenAI credentials missing. Falling back to default sub-niches.");
    return [niche, `${niche} luxury`, `${niche} affordable`, `${niche} sustainable`, `${niche} premium`];
  }

  const prompt = `You are a B2B lead generation expert. The user wants to find eCommerce stores in the following broad niche and country.
Niche: ${niche}
Country: ${country}

To maximize search results on Google, generate exactly 10 highly specific "sub-niches" or target keyword variations that represent different segments of this industry.
For example, if the niche is "Clothing", you might return: "mens streetwear", "womens activewear", "vintage apparel", "sustainable fashion", "kids winter wear", etc.

Return a JSON object with a single key "subNiches" containing an array of exactly 10 strings. Do not include any other text.`;

  try {
    const url = `${baseUrl.replace(/\/$/, '')}/openai/deployments/${deployment}/chat/completions?api-version=${apiVersion}`;
    
    const response = await axios.post(url, {
      messages: [{ role: "user", content: prompt }],
      max_tokens: 500,
      temperature: 0.7,
      response_format: { type: "json_object" }
    }, {
      headers: {
        'api-key': apiKey,
        'Content-Type': 'application/json'
      }
    });

    const aiContent = response.data.choices[0].message.content;
    const parsed = JSON.parse(aiContent);
    
    if (parsed.subNiches && Array.isArray(parsed.subNiches)) {
      return parsed.subNiches;
    }
    
    throw new Error("Invalid format returned by OpenAI");
  } catch (error: any) {
    console.error('Error generating sub-niches:', error.message);
    
    // Provide a solid fallback list so the pipeline doesn't crash
    console.warn("Using fallback sub-niches to keep the discovery engine running...");
    return [
      niche,
      `premium ${niche}`,
      `affordable ${niche}`,
      `sustainable ${niche}`,
      `luxury ${niche}`,
      `handmade ${niche}`,
      `custom ${niche}`,
      `wholesale ${niche}`,
      `independent ${niche} brands`,
      `boutique ${niche}`
    ];
  }
};
