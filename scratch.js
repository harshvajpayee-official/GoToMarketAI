require('dotenv').config();
const { enrichDecisionMakers } = require('./src/services/decisionMaker');
const tsNode = require('ts-node');

async function testHunter() {
  tsNode.register({
    compilerOptions: {
      module: 'CommonJS'
    }
  });
  const decisionMaker = require('./src/services/decisionMaker.ts');
  const contacts = await decisionMaker.enrichDecisionMakers('Minimalist', 'https://beminimalist.co/', []);
  console.log(JSON.stringify(contacts, null, 2));
}

testHunter();
