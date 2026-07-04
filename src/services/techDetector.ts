import axios from 'axios';
import * as cheerio from 'cheerio';

export interface TechDetectionResult {
  stack: string[];
  finalUrl: string;
}

export const detectTechStack = async (url: string): Promise<TechDetectionResult> => {
  try {
    const response = await axios.get(url, { timeout: 10000 });
    const html = response.data;
    const headers = JSON.stringify(response.headers).toLowerCase();
    const fullSource = (html + headers).toLowerCase();

    // Axios automatic redirects: response.request.res.responseUrl gives the final landed URL
    let finalUrl = url;
    if (response.request && response.request.res && response.request.res.responseUrl) {
      finalUrl = response.request.res.responseUrl;
    }

    // Some Shopify stores do not redirect their .myshopify.com domains natively.
    // Instead, they use a canonical link in the HTML header to point to the real domain.
    if (finalUrl.includes('.myshopify.com')) {
      const $ = cheerio.load(html);
      const canonical = $('link[rel="canonical"]').attr('href');
      if (canonical && !canonical.includes('.myshopify.com')) {
        finalUrl = canonical;
      }
    }

    const detected: Set<string> = new Set();

    // Basic Regex/String matching for common technologies
    const techSignatures = [
      { name: 'Shopify', sigs: ['cdn.shopify.com/s/files/', 'window.shopify', 'shopify.checkout'] },
      { name: 'WooCommerce', sigs: ['woocommerce'] },
      { name: 'WordPress', sigs: ['wp-content', 'wp-includes'] },
      { name: 'Magento', sigs: ['mage/cookies', 'magento'] },
      { name: 'Google Analytics', sigs: ['google-analytics.com', 'gtag'] },
      { name: 'Google Tag Manager', sigs: ['googletagmanager.com'] },
      { name: 'Facebook Pixel', sigs: ['connect.facebook.net', 'fbevents.js'] },
      { name: 'Klaviyo', sigs: ['klaviyo.com'] },
      { name: 'Mailchimp', sigs: ['mailchimp.com'] },
      { name: 'HubSpot', sigs: ['hs-scripts.com', 'hubspot'] },
      { name: 'Hotjar', sigs: ['static.hotjar.com'] },
      { name: 'Mixpanel', sigs: ['mixpanel.com'] },
      { name: 'Next.js', sigs: ['_next/static'] },
      { name: 'React', sigs: ['react', 'react-dom'] },
    ];

    techSignatures.forEach(tech => {
      for (const sig of tech.sigs) {
        if (fullSource.includes(sig)) {
          detected.add(tech.name);
          break;
        }
      }
    });

    return {
      stack: Array.from(detected),
      finalUrl: finalUrl
    };
  } catch (err) {
    console.error(`Tech detection failed for ${url}:`, err);
    return { stack: [], finalUrl: url };
  }
};
