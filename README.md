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

The building detail page includes a Groq-powered advisor. Configure `GROQ_API_KEY` as a **server-side secret/environment variable** in the deployment platform, then redeploy or restart the server. Do not use a `VITE_` prefix or put the key in browser code. `GROQ_MODEL` is optional; when omitted, ordinary advisor questions use `llama-3.3-70b-versatile`. Current product-price, seller, or availability questions use `openai/gpt-oss-120b` with Groq's built-in `browser_search` tool, which searches public web pages at request time. For local development, place these values in an ignored `.env.local` file. The advisor sends the current building estimate and the user's question to Groq; it does not persist chat history.

The panel card shows a dated example from WAAREE's official shop and calculates a separate panel-only scenario beside the app's full-system planning estimate. Amazon.in, Flipkart, WAAREE, IndiaMART Thane, and nearby Google Maps searches are linked for checkout or supplier follow-up. These are not guaranteed offers: final prices, stock, pack size, freight, and pincode-based delivery must be verified with the retailer or seller. The live AI web search is not an authenticated Amazon/Flipkart catalog feed; current availability may not be indexed, and users should confirm it at checkout. Product imagery is locally served from the referenced manufacturer's listing; no image was generated.
