const fs = require('fs').promises;
const path = require('path');
const { google } = require('googleapis');
require('dotenv').config();

const SCOPES = ['https://www.googleapis.com/auth/gmail.modify'];

async function authorize() {
  // Check if we have refresh token in env
  if (process.env.GOOGLE_REFRESH_TOKEN) {
    const auth = new google.auth.OAuth2(
      process.env.GOOGLE_CLIENT_ID,
      process.env.GOOGLE_CLIENT_SECRET,
      'http://localhost'
    );
    auth.setCredentials({
      refresh_token: process.env.GOOGLE_REFRESH_TOKEN
    });
    return auth;
  }

  // If no refresh token, need to authenticate
  console.log('No refresh token found. Please run the initial authentication.');
  console.log('You need to set up Google OAuth credentials first.');
  console.log('Follow the instructions in README.md');
  process.exit(1);
}

async function getInboxEmails(auth) {
  const gmail = google.gmail({ version: 'v1', auth });

  try {
    const res = await gmail.users.messages.list({
      userId: 'me',
      labelIds: ['INBOX'],
      maxResults: 10,
    });

    const messages = res.data.messages || [];

    if (messages.length === 0) {
      console.log('No messages found in Inbox.');
      return null;
    }

    console.log(`Found ${messages.length} message(s) in Inbox.`);
    return { gmail, messages };
  } catch (error) {
    console.error('Error fetching messages:', error);
    throw error;
  }
}

async function removeInboxLabel(gmail, messageId) {
  try {
    const message = await gmail.users.messages.get({
      userId: 'me',
      id: messageId,
    });

    const headers = message.data.payload.headers;
    const subject = headers.find(h => h.name === 'Subject')?.value || 'No Subject';
    const from = headers.find(h => h.name === 'From')?.value || 'Unknown Sender';
    const date = headers.find(h => h.name === 'Date')?.value || 'Unknown Date';

    console.log('\n📧 Processing first email:');
    console.log(`   Subject: ${subject}`);
    console.log(`   From: ${from}`);
    console.log(`   Date: ${date}`);
    console.log(`   Message ID: ${messageId}`);

    await gmail.users.messages.modify({
      userId: 'me',
      id: messageId,
      requestBody: {
        removeLabelIds: ['INBOX'],
      },
    });

    console.log('\n✅ Successfully removed "Inbox" label from the email!');

    return {
      id: messageId,
      subject,
      from,
      date,
    };
  } catch (error) {
    console.error('Error removing label:', error);
    throw error;
  }
}

async function main() {
  try {
    console.log('🔐 Authenticating with Gmail API...');
    const auth = await authorize();

    console.log('📥 Fetching emails from Inbox...');
    const result = await getInboxEmails(auth);

    if (!result) {
      return;
    }

    const { gmail, messages } = result;
    const firstMessage = messages[0];

    console.log(`\n🎯 Removing "Inbox" label from the first email...`);
    await removeInboxLabel(gmail, firstMessage.id);

    console.log('\n🎉 Script completed successfully!');
  } catch (error) {
    console.error('❌ An error occurred:', error.message);
    if (error.message.includes('ENOENT')) {
      console.error('\n⚠️  Please make sure you have downloaded your credentials.json file from Google Cloud Console.');
      console.error('   Follow the instructions in README.md to set up your credentials.');
    }
  }
}

main();