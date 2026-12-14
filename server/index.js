import app from "./app.js";
import {env} from "./config/env.js";
import { connectDB } from "./config/db.js";
import { startScheduler } from "./jobs/scheduler.js";

// Database connection and other setup code can go here

async function bootstrap() {
  await connectDB();
  app.listen(env.backendPort, () => {
    console.log(`API listening on http://localhost:${env.backendPort}`);
  });
  // after listen so a bad cron expression can't block the api from coming up
  startScheduler();
  // the rest of the site works without it, so a missing key only turns the help chat off
  if (!env.geminiApiKey) console.log("Help chatbot is off: add GEMINI_API_KEY to .env to turn it on");
}
bootstrap();