const axios = require('axios');
const cheerio = require('cheerio');
async function test() {
  const res = await axios.get('https://larroude-com.myshopify.com/');
  const $ = cheerio.load(res.data);
  const canonical = $('link[rel="canonical"]').attr('href');
  console.log("Canonical URL:", canonical);
}
test();
