const fs = require('fs').promises;
const path = require('path');
const readline = require('readline');

const PROCESSED_EMAILS_PATH = path.join(process.cwd(), 'processed-emails.json');

const rl = readline.createInterface({
  input: process.stdin,
  output: process.stdout
});

async function clearProcessedEmails() {
  try {
    // Check if file exists
    let processedEmails = {};
    try {
      const content = await fs.readFile(PROCESSED_EMAILS_PATH, 'utf-8');
      processedEmails = JSON.parse(content);
    } catch (err) {
      console.log('No processed emails file found.');
      rl.close();
      return;
    }

    const emailCount = Object.keys(processedEmails).length;

    if (emailCount === 0) {
      console.log('No processed emails to clear.');
      rl.close();
      return;
    }

    console.log(`Found ${emailCount} processed email(s).`);

    rl.question('Are you sure you want to clear all processed emails? (yes/no): ', async (answer) => {
      if (answer.toLowerCase() === 'yes' || answer.toLowerCase() === 'y') {
        await fs.writeFile(PROCESSED_EMAILS_PATH, JSON.stringify({}, null, 2));
        console.log(`✅ Cleared ${emailCount} processed email(s).`);
        console.log('The analyzer will now re-process all emails on the next run.');
      } else {
        console.log('❌ Operation cancelled.');
      }
      rl.close();
    });

  } catch (error) {
    console.error('Error:', error.message);
    rl.close();
  }
}

clearProcessedEmails();