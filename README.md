# Get It Done

do it

This project was built with [Lovable](https://lovable.dev).

## Build with Lovable

Continue developing this project in the [Lovable editor](https://lovable.dev/projects/e37a92b2-d6fe-4e26-9da5-695ea7bac889).

- **Ship faster**: describe what you want to build and Lovable handles the code.
- **Stay in sync**: every change made in Lovable is committed straight to this repository.
- **Full ownership**: this code is yours. Push to `main` on GitHub and your changes sync back into Lovable, ready for your next prompt.

## Development

Prefer working locally? You need Node.js and npm — [install with nvm](https://github.com/nvm-sh/nvm#installing-and-updating).

```sh
git clone <this-repository-url>
cd <repository-name>
npm i
npm run dev
```

## SunRoof AI Advisor

The building detail page includes a Groq-powered advisor. Configure `GROQ_API_KEY` as a **server-side secret/environment variable** in the deployment platform, then redeploy or restart the server. Do not use a `VITE_` prefix or put the key in browser code. `GROQ_MODEL` is optional; when omitted the server uses `llama-3.3-70b-versatile`. For local development, place these values in an ignored `.env.local` file. The advisor sends the current building estimate and the user's question to Groq; it does not persist chat history.
