const fs = require('fs').promises;
const fsSync = require('fs');
const path = require('path');
const yaml = require('js-yaml');
const { google } = require('googleapis');
const { classifyEmail } = require('./emailClassifier');
require('dotenv').config();

// Load configuration
let config = {};
try {
  const configContent = fsSync.readFileSync(path.join(process.cwd(), 'config.yaml'), 'utf8');
  config = yaml.load(configContent);
} catch (error) {
  console.log('Config.yaml not found, using config.example.yaml');
  try {
    const configContent = fsSync.readFileSync(path.join(process.cwd(), 'config.example.yaml'), 'utf8');
    config = yaml.load(configContent);
  } catch (err) {
    console.error('No configuration file found!');
    process.exit(1);
  }
}

const SCOPES = config.gmail?.scopes || ['https://www.googleapis.com/auth/gmail.modify'];
const LOG_PATH = path.join(process.cwd(), 'email-analysis.log');
const PROCESSED_EMAILS_PATH = path.join(process.cwd(), 'processed-emails.json');
const MANUAL_REVIEW_PATH = path.join(process.cwd(), 'manual-review.json');

// Use env variables first, then config values as fallback
const CONFIDENCE_THRESHOLD = parseFloat(process.env.CONFIDENCE_THRESHOLD) || config.processing?.confidenceThreshold || 0.75;
const PARALLEL_BATCH_SIZE = parseInt(process.env.PARALLEL_BATCH_SIZE) || config.processing?.parallelBatchSize || 10;
const TARGET_UNPROCESSED_EMAILS = parseInt(process.env.TARGET_EMAILS) || config.processing?.targetEmails || 10;
const MAX_FETCH_ATTEMPTS = config.processing?.maxFetchAttempts || 10;
const FETCH_BATCH_SIZE = config.processing?.fetchBatchSize || 20;
const MAX_RETRIES = config.processing?.maxRetries || 3;
const RETRY_DELAY_BASE = config.processing?.retryDelayBase || 1000;
const API_DELAY_MS = config.processing?.apiDelayMs || 100;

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

async function loadProcessedEmails() {
  try {
    const content = await fs.readFile(PROCESSED_EMAILS_PATH, 'utf-8');
    return JSON.parse(content);
  } catch (err) {
    return {};
  }
}

async function saveProcessedEmail(emailId, processedData) {
  let processedEmails = await loadProcessedEmails();
  processedEmails[emailId] = {
    ...processedData,
    processedAt: new Date().toISOString()
  };
  await fs.writeFile(PROCESSED_EMAILS_PATH, JSON.stringify(processedEmails, null, 2));
}

async function saveForManualReview(emailInfo, error, retryCount) {
  let manualReviews = [];
  try {
    const content = await fs.readFile(MANUAL_REVIEW_PATH, 'utf-8');
    manualReviews = JSON.parse(content);
  } catch (err) {
    // File doesn't exist yet
  }

  manualReviews.push({
    timestamp: new Date().toISOString(),
    emailId: emailInfo.id,
    subject: emailInfo.subject,
    from: emailInfo.from,
    date: emailInfo.date,
    error: error.message || error,
    retriesAttempted: retryCount,
    requiresManualReview: true
  });

  await fs.writeFile(MANUAL_REVIEW_PATH, JSON.stringify(manualReviews, null, 2));
}

function extractTextFromPayload(payload) {
  let text = '';

  if (payload.body && payload.body.data) {
    text += Buffer.from(payload.body.data, 'base64').toString('utf-8');
  }

  if (payload.parts) {
    for (const part of payload.parts) {
      if (part.mimeType === 'text/plain' && part.body && part.body.data) {
        text += Buffer.from(part.body.data, 'base64').toString('utf-8');
      } else if (part.mimeType === 'text/html' && part.body && part.body.data && !text) {
        const htmlContent = Buffer.from(part.body.data, 'base64').toString('utf-8');
        text += htmlContent.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();
      } else if (part.parts) {
        text += extractTextFromPayload(part);
      }
    }
  }

  return text.trim();
}

async function getEmailContent(gmail, messageId) {
  try {
    const message = await gmail.users.messages.get({
      userId: 'me',
      id: messageId,
      format: 'full'
    });

    const headers = message.data.payload.headers;
    const subject = headers.find(h => h.name === 'Subject')?.value || 'No Subject';
    const from = headers.find(h => h.name === 'From')?.value || 'Unknown Sender';
    const date = headers.find(h => h.name === 'Date')?.value || 'Unknown Date';

    const body = extractTextFromPayload(message.data.payload);

    return {
      id: messageId,
      subject,
      from,
      date,
      body: body.substring(0, 3000),
      labelIds: message.data.labelIds || []
    };
  } catch (error) {
    throw new Error(`Failed to fetch email content: ${error.message}`);
  }
}

async function logAnalysis(emailInfo, classification, action) {
  const logEntry = {
    timestamp: new Date().toISOString(),
    emailId: emailInfo.id,
    subject: emailInfo.subject,
    from: emailInfo.from,
    classification: classification ? {
      emailType: classification.emailType,
      requiresAction: classification.requiresAction,
      shouldArchive: classification.shouldArchive,
      confidence: classification.confidence,
      reasoning: classification.reasoning,
      actionRequired: classification.actionRequired
    } : null,
    action: action,
    confidenceThreshold: CONFIDENCE_THRESHOLD
  };

  try {
    let logs = [];
    try {
      const existingLogs = await fs.readFile(LOG_PATH, 'utf-8');
      logs = JSON.parse(existingLogs);
    } catch (err) {
      // File doesn't exist yet
    }

    logs.push(logEntry);
    await fs.writeFile(LOG_PATH, JSON.stringify(logs, null, 2));
  } catch (error) {
    console.error('Error writing to log file:', error);
  }
}

async function processEmailWithRetry(gmail, emailInfo, retryCount = 0) {
  try {
    if (!process.env.OPENAI_API_KEY) {
      throw new Error('OPENAI_API_KEY not found in environment variables');
    }

    const classification = await classifyEmail({
      subject: emailInfo.subject,
      from: emailInfo.from,
      body: emailInfo.body
    });

    let action = 'NO_ACTION';

    // Check if email should be archived based on type and confidence
    if (classification.shouldArchive &&
        !classification.requiresAction &&
        classification.confidence >= CONFIDENCE_THRESHOLD) {

      await gmail.users.messages.modify({
        userId: 'me',
        id: emailInfo.id,
        requestBody: {
          removeLabelIds: ['INBOX', 'UNREAD'],
        },
      });

      action = `ARCHIVED_${classification.emailType}`;

    } else if (classification.shouldArchive && classification.confidence < CONFIDENCE_THRESHOLD) {
      action = 'LOGGED_LOW_CONFIDENCE';
    } else if (classification.requiresAction) {
      action = `KEPT_IN_INBOX_ACTION_REQUIRED`;
    } else {
      action = 'KEPT_IN_INBOX';
    }

    await logAnalysis(emailInfo, classification, action);
    await saveProcessedEmail(emailInfo.id, {
      subject: emailInfo.subject,
      from: emailInfo.from,
      date: emailInfo.date,
      classification,
      action,
      retriesNeeded: retryCount
    });

    return {
      success: true,
      emailInfo,
      classification,
      action,
      retriesNeeded: retryCount
    };

  } catch (error) {
    if (retryCount < MAX_RETRIES) {
      const delay = RETRY_DELAY_BASE * Math.pow(2, retryCount);
      await new Promise(resolve => setTimeout(resolve, delay));
      return processEmailWithRetry(gmail, emailInfo, retryCount + 1);
    }

    // Max retries reached, save for manual review
    await saveForManualReview(emailInfo, error, retryCount);
    await logAnalysis(emailInfo, null, 'FAILED_MANUAL_REVIEW_REQUIRED');
    await saveProcessedEmail(emailInfo.id, {
      subject: emailInfo.subject,
      from: emailInfo.from,
      date: emailInfo.date,
      error: error.message,
      action: 'FAILED_MANUAL_REVIEW_REQUIRED',
      retriesAttempted: retryCount
    });

    return {
      success: false,
      emailInfo,
      error: error.message,
      retriesAttempted: retryCount
    };
  }
}

async function processEmailBatch(gmail, emailBatch) {
  console.log(`\n🚀 Processing batch of ${emailBatch.length} emails in parallel...`);

  const startTime = Date.now();
  const promises = emailBatch.map(async (message, index) => {
    // Add small delay between starting each parallel task to avoid rate limits
    await new Promise(resolve => setTimeout(resolve, index * API_DELAY_MS));

    try {
      const emailInfo = await getEmailContent(gmail, message.id);
      const result = await processEmailWithRetry(gmail, emailInfo);

      // Log individual email result
      if (result.success) {
        const emojiMap = {
          'ARCHIVED_JOB_ACKNOWLEDGMENT': '✅',
          'KEPT_IN_INBOX_ACTION_REQUIRED': '⚠️',
          'KEPT_IN_INBOX': '📌',
          'LOGGED_LOW_CONFIDENCE': '🤔'
        };
        const emoji = emojiMap[result.action] || '📧';
        const typeLabel = result.classification ? `[${result.classification.emailType}]` : '';
        console.log(`   ${emoji} [${index + 1}/${emailBatch.length}] ${typeLabel} "${emailInfo.subject.substring(0, 40)}..." - ${result.action}`);
        if (result.retriesNeeded > 0) {
          console.log(`      ↻ Required ${result.retriesNeeded} retry(ies)`);
        }
      } else {
        console.log(`   ❌ [${index + 1}/${emailBatch.length}] "${result.emailInfo.subject.substring(0, 50)}..." - FAILED after ${result.retriesAttempted} retries`);
      }

      return result;
    } catch (error) {
      console.log(`   ❌ [${index + 1}/${emailBatch.length}] Message ${message.id} - Fatal error: ${error.message}`);
      return {
        success: false,
        error: error.message,
        emailId: message.id
      };
    }
  });

  const results = await Promise.all(promises);
  const processingTime = ((Date.now() - startTime) / 1000).toFixed(1);

  console.log(`   ⏱️  Batch processing completed in ${processingTime}s`);

  return results;
}

async function fetchEmailBatch(gmail, pageToken = null, maxResults = FETCH_BATCH_SIZE) {
  try {
    const params = {
      userId: 'me',
      labelIds: ['INBOX'],
      maxResults: maxResults
    };

    if (pageToken) {
      params.pageToken = pageToken;
    }

    const res = await gmail.users.messages.list(params);
    return {
      messages: res.data.messages || [],
      nextPageToken: res.data.nextPageToken
    };
  } catch (error) {
    console.error('Error fetching email batch:', error);
    throw error;
  }
}

async function getUnprocessedEmails(gmail, targetCount = TARGET_UNPROCESSED_EMAILS) {
  const processedEmails = await loadProcessedEmails();
  const unprocessedEmails = [];
  let pageToken = null;
  let fetchAttempts = 0;
  let totalFetched = 0;

  console.log(`\n🔍 Looking for ${targetCount} unprocessed emails...`);
  console.log(`📊 Already processed: ${Object.keys(processedEmails).length} emails\n`);

  while (unprocessedEmails.length < targetCount && fetchAttempts < MAX_FETCH_ATTEMPTS) {
    fetchAttempts++;
    console.log(`📥 Fetching batch ${fetchAttempts}...`);

    const { messages, nextPageToken } = await fetchEmailBatch(gmail, pageToken);

    if (messages.length === 0) {
      console.log('   No more emails available in inbox');
      break;
    }

    totalFetched += messages.length;
    let newInBatch = 0;

    for (const message of messages) {
      if (!processedEmails[message.id]) {
        unprocessedEmails.push(message);
        newInBatch++;
        if (unprocessedEmails.length >= targetCount) {
          break;
        }
      }
    }

    console.log(`   Found ${newInBatch} new emails in this batch (${messages.length} total)`);

    if (!nextPageToken) {
      console.log('   Reached end of inbox');
      break;
    }

    pageToken = nextPageToken;
  }

  console.log(`\n📊 Fetch Summary:`);
  console.log(`   - Fetched ${totalFetched} emails across ${fetchAttempts} batch(es)`);
  console.log(`   - Found ${unprocessedEmails.length} unprocessed emails`);
  console.log(`   - Skipped ${totalFetched - unprocessedEmails.length} already processed emails`);

  return unprocessedEmails;
}

async function main() {
  try {
    if (!process.env.OPENAI_API_KEY) {
      console.error('❌ OPENAI_API_KEY not found!');
      console.error('Please create a .env file with your OpenAI API key:');
      console.error('OPENAI_API_KEY=your-api-key-here');
      return;
    }

    console.log('🔐 Authenticating with Gmail API...');
    const auth = await authorize();
    const gmail = google.gmail({ version: 'v1', auth });

    console.log('\n📧 Email Analyzer (Parallel Processing Version)');
    console.log(`⚡ Processing up to ${PARALLEL_BATCH_SIZE} emails in parallel`);
    console.log('═'.repeat(60));

    const unprocessedEmails = await getUnprocessedEmails(gmail, TARGET_UNPROCESSED_EMAILS);

    if (unprocessedEmails.length === 0) {
      console.log('\n✅ All emails in inbox have been processed!');
      console.log('No new emails to analyze.');
      return;
    }

    console.log(`\n🎯 Processing ${unprocessedEmails.length} unprocessed email(s)`);
    console.log('═'.repeat(60));

    const startTime = Date.now();
    let allResults = [];

    // Process emails in batches
    for (let i = 0; i < unprocessedEmails.length; i += PARALLEL_BATCH_SIZE) {
      const batch = unprocessedEmails.slice(i, i + PARALLEL_BATCH_SIZE);
      const batchNumber = Math.floor(i / PARALLEL_BATCH_SIZE) + 1;
      const totalBatches = Math.ceil(unprocessedEmails.length / PARALLEL_BATCH_SIZE);

      console.log(`\n📦 Batch ${batchNumber}/${totalBatches}`);
      console.log('─'.repeat(60));

      const batchResults = await processEmailBatch(gmail, batch);
      allResults = allResults.concat(batchResults);

      // Add delay between batches to avoid rate limits
      if (i + PARALLEL_BATCH_SIZE < unprocessedEmails.length) {
        await new Promise(resolve => setTimeout(resolve, 500));
      }
    }

    // Calculate statistics
    const successful = allResults.filter(r => r.success);
    const failed = allResults.filter(r => !r.success);
    const archivedJobAck = successful.filter(r => r.action === 'ARCHIVED_JOB_ACKNOWLEDGMENT').length;
    const keptActionRequired = successful.filter(r => r.action === 'KEPT_IN_INBOX_ACTION_REQUIRED').length;
    const keptInInbox = successful.filter(r => r.action === 'KEPT_IN_INBOX').length;
    const lowConfidenceCount = successful.filter(r => r.action === 'LOGGED_LOW_CONFIDENCE').length;
    const retriedEmails = successful.filter(r => r.retriesNeeded > 0);
    const totalProcessingTime = ((Date.now() - startTime) / 1000).toFixed(1);

    // Count by email type
    const typeCounts = {};
    successful.forEach(r => {
      if (r.classification && r.classification.emailType) {
        typeCounts[r.classification.emailType] = (typeCounts[r.classification.emailType] || 0) + 1;
      }
    });

    console.log('\n🎉 Email analysis complete!');
    console.log('═'.repeat(60));
    console.log(`📊 Results Summary:`);
    console.log(`   - Total processed: ${allResults.length} emails in ${totalProcessingTime}s`);
    console.log(`   - Successful: ${successful.length} emails`);
    if (archivedJobAck > 0) {
      console.log(`     ✅ Auto-archived: ${archivedJobAck} job acknowledgments`);
    }
    if (keptActionRequired > 0) {
      console.log(`     ⚠️  Action required: ${keptActionRequired} emails`);
    }
    if (keptInInbox > 0) {
      console.log(`     📌 Kept in inbox: ${keptInInbox} emails`);
    }
    if (lowConfidenceCount > 0) {
      console.log(`     🤔 Low confidence: ${lowConfidenceCount} emails (logged for review)`);
    }

    console.log(`\n📧 Email Types Identified:`);
    Object.entries(typeCounts).forEach(([type, count]) => {
      const typeEmoji = {
        'JOB_ACKNOWLEDGMENT': '💼',
        'JOB_ACTION_REQUIRED': '⚠️',
        'NEWS_NEWSLETTER': '📰',
        'TRANSACTION_NOTIFICATION': '💳',
        'MARKETING_PROMOTIONAL': '📢',
        'PERSONAL': '👤',
        'OTHER': '📧'
      };
      console.log(`     ${typeEmoji[type] || '📧'} ${type}: ${count}`);
    });

    if (retriedEmails.length > 0) {
      console.log(`\n   - Required retries: ${retriedEmails.length} emails`);
    }
    if (failed.length > 0) {
      console.log(`   - ⚠️  Failed: ${failed.length} emails (saved for manual review)`);
    }
    console.log(`   - Average time per email: ${(totalProcessingTime / allResults.length).toFixed(2)}s`);
    console.log(`\n📄 Logs saved to:`);
    console.log(`   - Analysis log: ${LOG_PATH}`);
    console.log(`   - Processed emails: ${PROCESSED_EMAILS_PATH}`);
    if (failed.length > 0) {
      console.log(`   - 🔍 Manual review required: ${MANUAL_REVIEW_PATH}`);
    }

  } catch (error) {
    console.error('❌ Fatal error:', error.message);
    if (error.message.includes('ENOENT')) {
      console.error('\n⚠️  Please make sure you have credentials.json file.');
    }
  }
}

main();