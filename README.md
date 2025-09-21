# Email Analyzer - AI-Powered Gmail Inbox Management

An intelligent email classification and management system that uses OpenAI's GPT-4 to automatically organize your Gmail inbox. The tool analyzes incoming emails, classifies them by type, determines if they require action, and automatically archives or keeps them in your inbox accordingly.

## Features

- **Intelligent Classification**: Uses AI to categorize emails (job applications, newsletters, transactions, etc.)
- **Action Detection**: Identifies emails that require your response or action
- **Automatic Organization**: Archives emails that don't need attention, keeps important ones in inbox
- **Confidence Scoring**: Only processes emails when classification confidence is high
- **Batch Processing**: Efficiently processes multiple emails in parallel
- **Customizable Rules**: Configure your own email categories and classification rules
- **Safe Processing**: Maintains a log of all processed emails for review

## How It Works

1. **Connects to Gmail**: Uses OAuth2 to securely access your Gmail inbox
2. **Fetches Unprocessed Emails**: Retrieves emails that haven't been analyzed yet
3. **AI Classification**: Each email is analyzed by GPT-4 to determine:
   - Email category (customizable via config)
   - Whether action is required from you
   - Whether it should be archived or kept in inbox
   - Confidence level of the classification
4. **Automatic Actions**:
   - Emails requiring no action are archived and marked as read
   - Important emails stay in your inbox
   - Low-confidence classifications are logged for manual review

## Prerequisites

- Node.js (v14 or higher)
- Gmail account
- Google Cloud Console account (free)
- OpenAI API key

## Setup Instructions

### 1. Clone and Install

```bash
git clone <repository-url>
cd email-analyzer
npm install --legacy-peer-deps
```

### 2. Set Up Google OAuth Credentials

1. Go to [Google Cloud Console](https://console.cloud.google.com)
2. Create a new project or select existing one
3. Enable the Gmail API:
   - Go to "APIs & Services" > "Library"
   - Search for "Gmail API"
   - Click and enable it
4. Create OAuth 2.0 credentials:
   - Go to "APIs & Services" > "Credentials"
   - Click "Create Credentials" > "OAuth client ID"
   - Choose "Desktop app" as application type
   - Download the credentials JSON
5. From the downloaded JSON, extract:
   - `client_id`
   - `client_secret`
   - `project_id`

### 3. Get OpenAI API Key

1. Go to [OpenAI Platform](https://platform.openai.com/api-keys)
2. Create a new API key
3. Copy the key (starts with `sk-`)

### 4. Configure Environment Variables

1. Copy the example environment file:
```bash
cp .env.example .env
```

2. Edit `.env` and add your credentials:
```env
# OpenAI Configuration
OPENAI_API_KEY="sk-your-actual-api-key-here"

# Google OAuth Configuration
GOOGLE_CLIENT_ID="your-client-id.apps.googleusercontent.com"
GOOGLE_CLIENT_SECRET="GOCSPX-your-client-secret"
GOOGLE_PROJECT_ID="your-project-id"
```

### 5. Initial Authentication

For the first run, you'll need to authenticate with Google:

1. Create a temporary authentication script (one-time use):
```javascript
// save as auth.js
const { authenticate } = require('@google-cloud/local-auth');
const fs = require('fs').promises;

async function getAuth() {
  const auth = await authenticate({
    scopes: ['https://www.googleapis.com/auth/gmail.modify'],
    keyfilePath: 'temp-creds.json', // create this file with your OAuth credentials
  });

  console.log('Refresh Token:', auth.credentials.refresh_token);
  console.log('Add this to your .env file as GOOGLE_REFRESH_TOKEN');
}

getAuth();
```

2. Create `temp-creds.json` with your OAuth credentials:
```json
{
  "installed": {
    "client_id": "your-client-id.apps.googleusercontent.com",
    "client_secret": "your-client-secret",
    "auth_uri": "https://accounts.google.com/o/oauth2/auth",
    "token_uri": "https://oauth2.googleapis.com/token",
    "redirect_uris": ["http://localhost"]
  }
}
```

3. Run `node auth.js` and follow the browser authentication
4. Copy the refresh token to your `.env` file
5. Delete `auth.js` and `temp-creds.json`

### 6. Customize Email Classification (Optional)

1. Copy the example configuration:
```bash
cp config.example.yaml config.yaml
```

2. Edit `config.yaml` to customize:
   - Email categories
   - Classification rules
   - Processing settings
   - Confidence thresholds

The configuration file includes detailed comments explaining each setting.

## Usage

### Analyze Emails

Run the main script to process emails:

```bash
npm run analyze
# or
node analyze-emails.js
```

The script will:
- Connect to your Gmail account
- Fetch unprocessed emails
- Classify each email using AI
- Take appropriate actions (archive/keep in inbox)
- Log all actions to `email-analysis.log`

### Other Commands

```bash
# Clear processed emails history (start fresh)
npm run clear-processed

# Remove inbox label from first email (testing)
npm run remove-label
```

## Configuration Options

### Environment Variables (.env)

- `OPENAI_API_KEY`: Your OpenAI API key (required)
- `GOOGLE_CLIENT_ID`: Google OAuth client ID (required)
- `GOOGLE_CLIENT_SECRET`: Google OAuth secret (required)
- `GOOGLE_REFRESH_TOKEN`: OAuth refresh token (required after first auth)
- `CONFIDENCE_THRESHOLD`: Minimum confidence for auto-processing (optional, default: 0.75)
- `PARALLEL_BATCH_SIZE`: Number of emails to process simultaneously (optional, default: 10)
- `TARGET_EMAILS`: Total emails to process per run (optional, default: 10)

### Configuration File (config.yaml)

The `config.yaml` file allows you to customize:

- **Email Categories**: Define your own categories beyond the defaults
- **Classification Prompt**: Customize the AI prompt for your specific needs
- **Processing Settings**:
  - Batch sizes
  - Retry logic
  - Rate limiting
  - Confidence thresholds

See `config.example.yaml` for all available options with explanations.

## Default Email Categories

1. **JOB_ACKNOWLEDGMENT**: Application confirmations (auto-archived)
2. **JOB_ACTION_REQUIRED**: Interview requests, follow-ups (kept in inbox)
3. **NEWS_NEWSLETTER**: News digests, newsletters (auto-archived)
4. **TRANSACTION_NOTIFICATION**: Payment alerts, receipts (contextual)
5. **MARKETING_PROMOTIONAL**: Sales, promotions (auto-archived)
6. **PERSONAL**: Personal messages (kept in inbox)
7. **OTHER**: Uncategorized emails

## Files Generated

- `processed-emails.json`: Database of all processed emails
- `email-analysis.log`: Detailed log of all operations
- `manual-review.json`: Emails that need manual review (low confidence)

These files are automatically created and updated. They're excluded from git.

## Security Notes

- Never commit `.env`, `config.yaml`, or any credential files
- The `.gitignore` file is configured to exclude sensitive data
- All credentials are stored as environment variables
- OAuth refresh tokens are used instead of storing passwords

## Troubleshooting

### "No refresh token found"
- You need to complete the initial authentication setup (see step 5)

### "Insufficient Permission" errors
- Ensure Gmail API is enabled in Google Cloud Console
- Check that the OAuth scopes include `gmail.modify`

### Rate limiting errors
- Reduce `PARALLEL_BATCH_SIZE` in your `.env` file
- Increase `apiDelayMs` in `config.yaml`

### Low confidence classifications
- Adjust the classification prompt in `config.yaml`
- Review `manual-review.json` for patterns
- Consider adding more specific rules for your email types

## Contributing

Feel free to fork this repository and customize it for your needs. The modular configuration system makes it easy to adapt for different email management strategies.

## License

MIT

## Disclaimer

This tool modifies your Gmail inbox by archiving emails and changing read status. Always review the `email-analysis.log` to ensure it's working as expected. Start with a small `TARGET_EMAILS` value for testing.