const { generateObject } = require('ai');
const { openai } = require('@ai-sdk/openai');
const { z } = require('zod');
const yaml = require('js-yaml');
const fs = require('fs').promises;
const path = require('path');

// Load config for categories and prompt
let config = {};
try {
  const configContent = fs.readFileSync(path.join(process.cwd(), 'config.yaml'), 'utf8');
  config = yaml.load(configContent);
} catch (error) {
  try {
    const configContent = fs.readFileSync(path.join(process.cwd(), 'config.example.yaml'), 'utf8');
    config = yaml.load(configContent);
  } catch (err) {
    console.error('No configuration file found!');
  }
}

const categories = config.emailClassification?.categories || [
  'JOB_ACKNOWLEDGMENT',
  'JOB_ACTION_REQUIRED',
  'NEWS_NEWSLETTER',
  'TRANSACTION_NOTIFICATION',
  'MARKETING_PROMOTIONAL',
  'PERSONAL',
  'OTHER'
];

const emailClassificationSchema = z.object({
  emailType: z.enum(categories).describe('The primary category of the email'),

  requiresAction: z.boolean()
    .describe('True if the email requires the recipient to take some action'),

  shouldArchive: z.boolean()
    .describe('True if this email should be automatically archived (removed from inbox)'),

  confidence: z.number().min(0).max(1)
    .describe('Confidence level of the classification (0-1)'),

  reasoning: z.string()
    .describe('Brief explanation of the classification decision'),

  actionRequired: z.string().nullable()
    .describe('If action is required, describe what action is needed. Null if no action required.')
}).strict();

const EMAIL_CLASSIFICATION_PROMPT = config.emailClassification?.prompt || `You are an expert email classifier that categorizes emails and determines if they require action.

=== EMAIL CATEGORIES ===

1. **JOB_ACKNOWLEDGMENT**: Job application acknowledgments that require NO action
   - "Thank you for applying" messages
   - "We received your application" confirmations
   - "We will review and get back to you" messages
   - Application status updates with no action required

2. **JOB_ACTION_REQUIRED**: Job-related emails requiring action
   - Interview scheduling requests
   - Requests for additional information
   - Assessment or test invitations
   - Calendar/scheduling links
   - Requests for availability

3. **NEWS_NEWSLETTER**: News, newsletters, and media updates
   - Bloomberg, WSJ, NYTimes, etc.
   - Tech newsletters (TechCrunch, Hacker News, etc.)
   - Industry updates and reports
   - Daily/weekly digests
   - News alerts and breaking news

4. **TRANSACTION_NOTIFICATION**: Financial transactions and purchase confirmations
   - Credit/debit card charges or authorizations
   - Bank transactions and alerts
   - Purchase receipts and order confirmations
   - Payment notifications (PayPal, Stripe, etc.)
   - Subscription charges
   - Mercury, bank, or financial service notifications

5. **MARKETING_PROMOTIONAL**: Marketing and promotional content
   - Product announcements
   - Sales and discounts
   - Service promotions
   - Company marketing emails

6. **PERSONAL**: Personal correspondence
   - Direct personal messages
   - Non-automated human communication

7. **OTHER**: Emails that don't fit other categories

=== ARCHIVING RULES ===

**Should be AUTO-ARCHIVED (shouldArchive: true):**
- JOB_ACKNOWLEDGMENT emails ONLY

**Should STAY IN INBOX (shouldArchive: false):**
- JOB_ACTION_REQUIRED emails
- NEWS_NEWSLETTER emails
- TRANSACTION_NOTIFICATION emails
- MARKETING_PROMOTIONAL emails
- PERSONAL emails
- OTHER emails
- Any email requiring action from recipient

=== EMAIL CONTENT ===
Subject: {{subject}}
From: {{from}}
Body:
{{body}}

=== OUTPUT ===
Analyze the email and return:
- emailType: the primary category
- requiresAction: true if recipient needs to do something
- shouldArchive: true if it should be auto-archived
- confidence: your confidence level (0-1)
- reasoning: brief explanation
- actionRequired: specific action needed (null if none)

Be precise with categories. If unsure, use lower confidence.`;

async function classifyEmail(emailContent, maxRetries = 3) {
  let lastError;

  for (let attempt = 1; attempt <= maxRetries; attempt++) {
    try {
      const prompt = EMAIL_CLASSIFICATION_PROMPT
        .replace('{{subject}}', emailContent.subject || 'No Subject')
        .replace('{{from}}', emailContent.from || 'Unknown Sender')
        .replace('{{body}}', emailContent.body || 'No Content');

      const result = await generateObject({
        model: openai('gpt-5-mini-2025-08-07'),
        schema: emailClassificationSchema,
        schemaName: 'EmailClassification',
        schemaDescription: 'Job application email classification',
        prompt: prompt,
        maxRetries: 0,
      });

      return result.object;
    } catch (error) {
      lastError = error;

      if (attempt < maxRetries) {
        console.log(`Classification attempt ${attempt} failed, retrying...`);
        await new Promise(resolve => setTimeout(resolve, Math.pow(2, attempt) * 1000));
      }
    }
  }

  throw new Error(`Failed to classify email after ${maxRetries} attempts: ${lastError?.message}`);
}

module.exports = {
  classifyEmail,
  emailClassificationSchema
};