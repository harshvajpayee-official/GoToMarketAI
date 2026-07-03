const axios = require('axios');
const API_KEY = '92607ad51addad905ceb2d4896793418a06f85d9';

async function testSerper() {
  try {
    const orgRes = await axios.post('https://google.serper.dev/search', {
      q: 'clothing D2C brands online store USA', gl: 'us', num: 20
    }, { headers: { 'X-API-KEY': API_KEY, 'Content-Type': 'application/json' } });
    console.log("Organic Results length:", orgRes.data.organic ? orgRes.data.organic.length : 0);
  } catch(e) {
    console.error("Organic Error:", e.response ? e.response.data : e.message);
  }
}
testSerper();
