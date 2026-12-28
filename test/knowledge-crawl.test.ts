import assert from "node:assert/strict";
import test from "node:test";
import {
  crawlProgress,
  createCrawlState,
  fetchPublicUrl,
  runCrawlBatch,
} from "../pipeline/api/knowledge-crawl.js";
import {
  parseRobotsTxt,
  robotsAllows,
  extractReadableText,
  distinctPageTitle,
} from "../pipeline/api/knowledge-html.js";
import {
  hostnameLooksInternal,
  isPrivateAddress,
  parsePublicHttpUrl,
} from "../pipeline/api/knowledge-ssrf.js";

const PUBLIC_IP = async () => ["93.184.216.34"];

function html(title: string, body: string, links: string[] = []): string {
  const anchors = links.map((href) => `<a href="${href}">${href}</a>`).join("");
  return `<html><head><title>${title}</title></head><body><main><h1>${title}</h1><p>${body}</p>${anchors}</main></body></html>`;
}

test("SSRF checks block private hosts, IPs, and credentialed URLs", () => {
  assert.equal(hostnameLooksInternal("localhost"), true);
  assert.equal(hostnameLooksInternal("127.0.0.1"), true);
  assert.equal(isPrivateAddress("10.0.0.8"), true);
  assert.equal(isPrivateAddress("192.168.1.9"), true);
  assert.equal(isPrivateAddress("169.254.169.254"), true);
  assert.equal(isPrivateAddress("8.8.8.8"), false);
  assert.equal(isPrivateAddress("100.64.1.9"), true);
  assert.equal(isPrivateAddress("::ffff:127.0.0.1"), true);
  assert.equal(isPrivateAddress("::ffff:7f00:1"), true);
  assert.equal(isPrivateAddress("0:0:0:0:0:ffff:7f00:1"), true);
  assert.equal(isPrivateAddress("64:ff9b::7f00:1"), true);
  const blocked = parsePublicHttpUrl("http://127.0.0.1/admin");
  assert.ok("error" in blocked);
  const creds = parsePublicHttpUrl("https://user:pass@example.com");
  assert.ok("error" in creds);
});

test("crawler refuses redirects onto private addresses", async () => {
  const fetchImpl = async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url === "https://example.com/start") {
      return new Response(null, { status: 302, headers: { location: "http://127.0.0.1/secret" } });
    }
    return new Response("no", { status: 404 });
  };
  const result = await fetchPublicUrl("https://example.com/start", {
    fetchImpl,
    resolveHost: PUBLIC_IP,
  }, "text/html");
  assert.ok("error" in result);
  assert.match(result.error, /private or internal/i);
});

test("robots.txt disallow is respected", () => {
  const rules = parseRobotsTxt("User-agent: *\nDisallow: /private\nAllow: /private/ok\n");
  assert.equal(robotsAllows("https://example.com/about", rules), true);
  assert.equal(robotsAllows("https://example.com/private/team", rules), false);
  assert.equal(robotsAllows("https://example.com/private/ok", rules), true);
});

test("readable extraction prefers main content", () => {
  const text = extractReadableText(
    "<html><body><nav>Menu Home About</nav><main><p>Northwind Studio designs solar canopies for civic buildings.</p></main></body></html>",
  );
  assert.match(text, /solar canopies/);
  assert.doesNotMatch(text, /Menu Home About/);
});

test("readable extraction drops menu chrome without a main landmark", () => {
  const text = extractReadableText(
    `<html><body>
      <div class="menu mainmenu"><ul><li>Home</li><li>Download</li><li>Support</li></ul></div>
      <div class="rightsidebar"><h4>Common Links</h4><ul><li>SQL Syntax</li></ul></div>
      <p>SQLite is a C-language library that implements a small, fast SQL database engine.</p>
    </body></html>`,
  );
  assert.match(text, /C-language library/);
  assert.doesNotMatch(text, /Common Links/);
  assert.doesNotMatch(text, /Download Support/);
  assert.match(text, /engine\./);
});

test("website crawl follows internal links, uses sitemap, and reports counts", async () => {
  const pages: Record<string, string> = {
    "https://client.example/robots.txt": "User-agent: *\nDisallow: /hidden\nSitemap: https://client.example/sitemap.xml\n",
    "https://client.example/sitemap.xml":
      "<urlset><url><loc>https://client.example/services</loc></url></urlset>",
    "https://client.example/": html(
      "Northwind Studio",
      "Northwind Studio builds solar canopies and publishes project notes for clients.",
      ["/about", "/hidden", "https://other.example/out"],
    ),
    "https://client.example/about": html(
      "About Northwind",
      "The studio was founded to design civic solar canopies with published performance data.",
    ),
    "https://client.example/services": html(
      "Services",
      "Services include canopy design, structural review, and on-site commissioning for civic projects.",
    ),
    "https://client.example/hidden": html("Hidden", "This page should not be imported because robots.txt blocks it."),
  };

  const fetchImpl = async (input: RequestInfo | URL) => {
    const url = String(input).replace(/\/$/, "") === "https://client.example" ? "https://client.example/" : String(input);
    const body = pages[url] ?? pages[String(input)];
    if (!body) return new Response("missing", { status: 404, headers: { "content-type": "text/plain" } });
    const type = url.endsWith(".txt")
      ? "text/plain"
      : url.endsWith(".xml")
        ? "application/xml"
        : "text/html";
    return new Response(body, { status: 200, headers: { "content-type": type } });
  };

  const created = createCrawlState("https://client.example/");
  assert.ok(!("error" in created));
  if ("error" in created) throw new Error("seed");
  let state = created;
  let done = false;
  for (let i = 0; i < 12 && !done; i += 1) {
    const step = await runCrawlBatch(state, { fetchImpl, resolveHost: PUBLIC_IP });
    state = step.state;
    done = step.done;
  }
  const progress = crawlProgress(state);
  assert.equal(done, true);
  assert.ok(progress.included >= 3, `included ${progress.included}`);
  assert.ok(progress.includedLinks.some((row) => row.url.includes("/about")));
  assert.ok(progress.includedLinks.some((row) => row.url.includes("/services")));
  assert.ok(progress.skippedLinks.some((row) => /robots/i.test(row.reason)));
  assert.equal(progress.includedLinks.some((row) => row.url.includes("other.example")), false);
  assert.ok(progress.discovered >= 3);
});

test("client-rendered pages import copy from same-site scripts", async () => {
  const pages: Record<string, { body: string; type: string }> = {
    "https://spa.example/robots.txt": { body: "User-agent: *\nDisallow:\n", type: "text/plain" },
    "https://spa.example/sitemap.xml": { body: "missing", type: "text/plain" },
    "https://spa.example/": {
      body: `<html><head><title>Marvel demo</title><meta name="description" content="Short metadata only."><script type="application/ld+json">{"name":"Marvel demo","description":"Ads, search, reception, and review operations for local service businesses."}</script></head><body><div id="root"></div><script src="/assets/index.js"></script></body></html>`,
      type: "text/html",
    },
    "https://spa.example/assets/index.js": {
      body: `const copy = "MarvelUs runs the client cycle for service businesses with ads, booking, support, and reviews.";
        const more = "Our support agent answers voice and chat and books the job after a missed call.";`,
      type: "application/javascript",
    },
  };
  const fetchImpl = async (input: RequestInfo | URL) => {
    const url = String(input);
    const row = pages[url] ?? pages[url.replace(/\/$/, "")];
    if (!row) return new Response("missing", { status: url.endsWith("sitemap.xml") ? 404 : 404 });
    return new Response(row.body, { status: 200, headers: { "content-type": row.type } });
  };
  const created = createCrawlState("https://spa.example/");
  assert.ok(!("error" in created));
  if ("error" in created) throw new Error("seed");
  const step = await runCrawlBatch(created, { fetchImpl, resolveHost: PUBLIC_IP });
  const progress = crawlProgress(step.state);
  assert.ok(progress.included >= 1, `included ${progress.included}`);
  assert.equal(progress.skippedLinks.some((row) => /readable text/i.test(row.reason)), false);
  assert.match(step.pages[0]?.text ?? "", /support agent answers voice and chat/);
});

test("shared SPA fallback text is not stored as unique page copy", async () => {
  const shell = (title: string) =>
    `<html><head><title>${title}</title><meta name="description" content="Short metadata only for this route."></head><body><div id="root"></div><script src="/assets/index.js"></script></body></html>`;
  const pages: Record<string, { body: string; type: string }> = {
    "https://spa.example/robots.txt": { body: "User-agent: *\nDisallow:\n", type: "text/plain" },
    "https://spa.example/sitemap.xml": { body: "missing", type: "text/plain" },
    "https://spa.example/": {
      body: shell("Get found, booked, helped, reviewed | MarvelUs"),
      type: "text/html",
    },
    "https://spa.example/revenue-capture-score": {
      body: shell("Get found, booked, helped, reviewed | MarvelUs"),
      type: "text/html",
    },
    "https://spa.example/assets/index.js": {
      body: `const copy = "MarvelUs runs the client cycle for service businesses with ads, booking, support, and reviews.";
        const more = "Our support agent answers voice and chat and books the job after a missed call.";
        const links = [{ href: "/revenue-capture-score" }];`,
      type: "application/javascript",
    },
  };
  const fetchImpl = async (input: RequestInfo | URL) => {
    const url = String(input);
    const row = pages[url] ?? pages[url.replace(/\/$/, "")];
    if (!row) return new Response("missing", { status: 404 });
    return new Response(row.body, { status: 200, headers: { "content-type": row.type } });
  };
  const created = createCrawlState("https://spa.example/");
  assert.ok(!("error" in created));
  if ("error" in created) throw new Error("seed");
  let state = created;
  let done = false;
  const texts: string[] = [];
  const titles: string[] = [];
  while (!done) {
    const step = await runCrawlBatch(state, { fetchImpl, resolveHost: PUBLIC_IP });
    state = step.state;
    done = step.done;
    for (const page of step.pages) {
      texts.push(page.text);
      titles.push(page.title);
    }
  }
  const progress = crawlProgress(state);
  assert.equal(progress.included, 1);
  assert.ok(progress.skippedLinks.some((row) => /site-wide text/i.test(row.reason)));
  assert.equal(progress.failedLinks.some((row) => /site-wide text/i.test(row.reason)), false);
  assert.equal(new Set(texts).size, texts.length);
  assert.ok(titles.every((title) => !/Get found, booked, helped, reviewed/i.test(title) || /Home|MarvelUs/i.test(title)));
});

test("route table chunk keeps a page whose file name does not match the path", async () => {
  const shell = (title: string) =>
    `<html><head><title>${title}</title></head><body><div id="root"></div><script src="/assets/index.js"></script></body></html>`;
  const pages: Record<string, { body: string; type: string }> = {
    "https://spa.example/robots.txt": { body: "User-agent: *\nDisallow:\n", type: "text/plain" },
    "https://spa.example/sitemap.xml": { body: "missing", type: "text/plain" },
    "https://spa.example/": { body: shell("Home"), type: "text/html" },
    "https://spa.example/revenue-capture-score": { body: shell("Home"), type: "text/html" },
    "https://spa.example/assets/index.js": {
      body: `dl=we.lazy(()=>Te(()=>import("./seo-audit.js")));
        const routes = [{path:"/revenue-capture-score",component:dl}];
        const copy = "MarvelUs runs the client cycle for service businesses with ads, booking, support, and reviews.";
        const links = [{ href: "/revenue-capture-score" }];`,
      type: "application/javascript",
    },
    "https://spa.example/assets/seo-audit.js": {
      body: `const copy = "The free preliminary questionnaire takes about four minutes and scores missed call readiness.";`,
      type: "application/javascript",
    },
  };
  const fetchImpl = async (input: RequestInfo | URL) => {
    const url = String(input);
    const row = pages[url] ?? pages[url.replace(/\/$/, "")];
    if (!row) return new Response("missing", { status: 404 });
    return new Response(row.body, { status: 200, headers: { "content-type": row.type } });
  };
  const created = createCrawlState("https://spa.example/");
  assert.ok(!("error" in created));
  if ("error" in created) throw new Error("seed");
  let state = created;
  let done = false;
  const texts: string[] = [];
  while (!done) {
    const step = await runCrawlBatch(state, { fetchImpl, resolveHost: PUBLIC_IP });
    state = step.state;
    done = step.done;
    texts.push(...step.pages.map((page) => page.text));
  }
  const progress = crawlProgress(state);
  assert.ok(progress.includedLinks.some((row) => row.url.includes("revenue-capture-score")));
  assert.ok(texts.some((text) => /four minutes/.test(text)));
});

test("crawl continues past the old page and depth limits", async () => {
  const pages: Record<string, string> = {
    "https://wide.example/robots.txt": "User-agent: *\nDisallow:\n",
    "https://wide.example/sitemap.xml": "missing",
  };
  const links = Array.from({ length: 44 }, (_, i) => `/p${i + 1}`);
  pages["https://wide.example/"] = html("Wide home", "Wide home publishes a long set of public notes for clients.", links);
  for (let i = 1; i <= 44; i += 1) {
    const next = i < 44 ? [`/p${i + 1}`] : [];
    pages[`https://wide.example/p${i}`] = html(`Page ${i}`, `Public note ${i} describes a distinct client project with measured results.`, next);
  }
  const fetchImpl = async (input: RequestInfo | URL) => {
    const url = String(input).replace(/\/$/, "") === "https://wide.example" ? "https://wide.example/" : String(input);
    const body = pages[url] ?? pages[String(input)];
    if (!body) return new Response("missing", { status: 404 });
    const type = url.endsWith(".txt") ? "text/plain" : url.endsWith(".xml") ? "application/xml" : "text/html";
    return new Response(body, { status: url.endsWith(".xml") ? 404 : 200, headers: { "content-type": type } });
  };
  const created = createCrawlState("https://wide.example/");
  assert.ok(!("error" in created));
  if ("error" in created) throw new Error("seed");
  let state = created;
  let done = false;
  for (let i = 0; i < 40 && !done; i += 1) {
    const step = await runCrawlBatch(state, { fetchImpl, resolveHost: PUBLIC_IP }, 3);
    state = step.state;
    done = step.done;
  }
  const progress = crawlProgress(state);
  assert.equal(done, true);
  assert.ok(progress.included > 36, `included ${progress.included}`);
  assert.ok(progress.includedLinks.some((row) => row.url.endsWith("/p44")));
});

test("Tavily extract replaces duplicate public page text", async () => {
  const shell =
    `<html><head><title>Get found, booked, helped, reviewed | MarvelUs</title></head><body><div id="root"></div><script src="/assets/index.js"></script></body></html>`;
  const fetchImpl = async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (url === "https://api.tavily.com/extract") {
      const body = JSON.parse(String(init?.body ?? "{}")) as { urls?: string };
      const target = String(body.urls ?? "");
      const raw = target.includes("revenue-capture-score")
        ? "The revenue capture score shows how many missed calls become booked jobs for a local service business."
        : "MarvelUs runs the client cycle for service businesses with ads, booking, support, and reviews.";
      return new Response(JSON.stringify({ results: [{ url: target, raw_content: raw }] }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    }
    if (url.endsWith("/robots.txt")) return new Response("User-agent: *\nDisallow:\n", { status: 200 });
    if (url.endsWith("/sitemap.xml")) return new Response("missing", { status: 404 });
    if (url.endsWith("/assets/index.js")) {
      return new Response(
        `const copy = "MarvelUs runs the client cycle for service businesses with ads, booking, support, and reviews.";
         const more = "Our support agent answers voice and chat and books the job after a missed call.";
         const links = [{ href: "/revenue-capture-score" }];`,
        { status: 200, headers: { "content-type": "application/javascript" } },
      );
    }
    return new Response(shell, { status: 200, headers: { "content-type": "text/html" } });
  };
  const created = createCrawlState("https://spa.example/");
  assert.ok(!("error" in created));
  if ("error" in created) throw new Error("seed");
  let state = created;
  let done = false;
  const pages: { url: string; title: string; text: string }[] = [];
  while (!done) {
    const step = await runCrawlBatch(state, {
      fetchImpl,
      resolveHost: PUBLIC_IP,
      tavilyApiKey: "tvly-test",
    });
    state = step.state;
    done = step.done;
    pages.push(...step.pages);
  }
  const revenue = pages.find((page) => page.url.includes("revenue-capture-score"));
  assert.ok(revenue, "revenue page included");
  assert.match(revenue?.text ?? "", /revenue capture score/);
  assert.match(revenue?.title ?? "", /Revenue capture score|revenue capture score/i);
});

test("weak extracted headings fall back to a readable URL title", () => {
  assert.equal(
    distinctPageTitle("Marvelus", "https://marvelus.cc/cost-of-missed-calls", "Twenty minutes. The average missed call costs a booked job.", "Marvelus"),
    "Cost Of Missed Calls",
  );
  assert.equal(
    distinctPageTitle("Marvelus", "https://marvelus.cc/illustrative-pricing", "Illustrative only. Prices depend on the service area.", "Marvelus"),
    "Illustrative Pricing",
  );
  assert.equal(
    distinctPageTitle("Marvelus", "https://marvelus.cc/not-as-a-crm", "Not as a CRM. The agent books the job and stops there.", "Marvelus"),
    "Not As A CRM",
  );
  assert.equal(
    distinctPageTitle("Seo", "https://marvelus.cc/services/seo", "Seo. Local pages explain the service area.", "Marvelus"),
    "Services SEO",
  );
  assert.equal(
    distinctPageTitle(
      "Get found, booked, helped, reviewed | MarvelUs",
      "https://marvelus.cc/seo",
      "LLM citation SEO, get cited by ChatGPT, Perplexity citations, generative engine optimization, GEO. LLM citation SEO for ChatGPT and Perplexity.",
      "Get found, booked, helped, reviewed | MarvelUs",
    ),
    "SEO",
  );
  assert.equal(
    distinctPageTitle(
      "Get found, booked, helped, reviewed | MarvelUs",
      "https://marvelus.cc/pricing",
      "Pick the type of service business you run. Our support agent answers the phone and the chat so a small team stops losing jobs to voicemail.",
      "Get found, booked, helped, reviewed | MarvelUs",
    ),
    "Pricing",
  );
  assert.equal(
    distinctPageTitle("Cost Of Missed Calls", "https://marvelus.cc/cost-of-missed-calls", "Cost Of Missed Calls. A missed call can lose the job.", "Marvelus"),
    "Cost Of Missed Calls",
  );
});

test("queued malformed addresses are skipped and redirected copies are not failed", async () => {
  const fetchImpl = async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url.endsWith("/robots.txt")) return new Response("User-agent: *\nDisallow:\n", { status: 200 });
    if (url.endsWith("/sitemap.xml")) return new Response("missing", { status: 404 });
    if (url.includes("%22")) return new Response("missing", { status: 404 });
    if (url === "https://wide.example/alias") {
      return new Response(null, { status: 301, headers: { location: "https://wide.example/home" } });
    }
    if (url === "https://wide.example/home") {
      return new Response(html("Home", "Homeowners insurance can cover a sudden burst pipe after a freeze."), {
        status: 200,
        headers: { "content-type": "text/html" },
      });
    }
    return new Response(html("Wide home", "Wide home publishes public notes for clients.", ["/home"]), {
      status: 200,
      headers: { "content-type": "text/html" },
    });
  };
  const created = createCrawlState("https://wide.example/");
  assert.ok(!("error" in created));
  if ("error" in created) throw new Error("seed");
  created.queue.push({ url: "https://wide.example/%22/bundling/%22", depth: 1 });
  created.queue.push({ url: "https://wide.example/alias", depth: 1 });
  let state = created;
  let done = false;
  for (let i = 0; i < 12 && !done; i += 1) {
    const step = await runCrawlBatch(state, { fetchImpl, resolveHost: PUBLIC_IP }, 3);
    state = step.state;
    done = step.done;
  }
  const progress = crawlProgress(state);
  assert.equal(done, true);
  assert.equal(progress.failed, 0);
  assert.ok(progress.skippedLinks.some((row) => row.url.includes("%22") && /malformed/i.test(row.reason)));
  assert.ok(progress.includedLinks.some((row) => row.url.endsWith("/home")));
  assert.equal(progress.includedLinks.filter((row) => row.url.endsWith("/home")).length, 1);
});

test("duplicate page text is retried and kept when the extract is distinct", async () => {
  const shared = "Liberty Mutual publishes the same long public introduction on several pages before the page copy begins.";
  const fetchImpl = async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (url === "https://api.tavily.com/extract") {
      const body = JSON.parse(String(init?.body ?? "{}")) as { urls?: string };
      const target = String(body.urls ?? "");
      const raw = target.includes("/about")
        ? "The about page explains how Liberty Mutual started and which states it serves today."
        : shared;
      return new Response(JSON.stringify({ results: [{ url: target, raw_content: raw }] }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    }
    if (url.endsWith("/robots.txt")) return new Response("User-agent: *\nDisallow:\n", { status: 200 });
    if (url.endsWith("/sitemap.xml")) return new Response("missing", { status: 404 });
    if (url.includes("/about")) {
      return new Response(html("Liberty", shared, ["/about"]), { status: 200, headers: { "content-type": "text/html" } });
    }
    return new Response(html("Liberty", shared, ["/about"]), { status: 200, headers: { "content-type": "text/html" } });
  };
  const created = createCrawlState("https://retry.example/");
  assert.ok(!("error" in created));
  if ("error" in created) throw new Error("seed");
  let state = created;
  let done = false;
  const pages: { url: string; text: string }[] = [];
  while (!done) {
    const step = await runCrawlBatch(state, { fetchImpl, resolveHost: PUBLIC_IP, tavilyApiKey: "tvly-test" });
    state = step.state;
    done = step.done;
    pages.push(...step.pages);
  }
  const about = pages.find((page) => page.url.includes("/about"));
  assert.ok(about, "about page included after retry");
  assert.match(about?.text ?? "", /about page explains/);
});

test("pages larger than the old limit still yield extracted text", async () => {
  const huge = `<html><head><title>Long page</title></head><body><main><p>Northwind Studio designs solar canopies for civic buildings and publishes notes.</p>${"x".repeat(1_600_000)}</main></body></html>`;
  const fetchImpl = async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url.endsWith("/robots.txt")) return new Response("User-agent: *\nDisallow:\n", { status: 200 });
    if (url.endsWith("/sitemap.xml")) return new Response("missing", { status: 404 });
    return new Response(huge, { status: 200, headers: { "content-type": "text/html" } });
  };
  const created = createCrawlState("https://long.example/");
  assert.ok(!("error" in created));
  if ("error" in created) throw new Error("seed");
  const step = await runCrawlBatch(created, { fetchImpl, resolveHost: PUBLIC_IP });
  assert.ok(crawlProgress(step.state).included >= 1);
});
