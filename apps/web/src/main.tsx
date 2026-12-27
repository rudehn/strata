// First, before anything makes a schema.
import "./lib/noEval.ts";
import { CSPProvider } from "@base-ui/react/csp-provider";
import { ICON_STROKE } from "@rudehn/ui";
import { LucideProvider } from "lucide-react";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter } from "react-router";
import { App } from "./App.tsx";
import "./app.css";

const root = document.getElementById("root");
if (!root) throw new Error("index.html has no element with the id root.");

createRoot(root).render(
  <StrictMode>
    {/* The content security policy allows no <style> elements. app.css holds the one rule Base UI would add. */}
    <CSPProvider disableStyleElements>
      <LucideProvider strokeWidth={ICON_STROKE}>
        {/* Not as a transition: the layer come to is drawn before the next key, which is then about what it shows. */}
        <BrowserRouter useTransitions={false}>
          <App />
        </BrowserRouter>
      </LucideProvider>
    </CSPProvider>
  </StrictMode>,
);
