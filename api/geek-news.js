const SOURCES = [
  {
    name: "Crunchyroll",
    category: "Anime e mangá",
    url: "https://cr-news-api-service.prd.crunchyrollsvc.com/v1/pt-BR/rss",
    filter: false
  },
  {
    name: "Anime News Network",
    category: "Anime",
    url: "https://www.animenewsnetwork.com/news/rss.xml?ann-edition=w",
    filter: false
  },
  {
    name: "IGN Games",
    category: "Games",
    url: "https://feeds.feedburner.com/ign/games-all",
    filter: false
  },
  {
    name: "PC Gamer",
    category: "Games",
    url: "https://www.pcgamer.com/rss/",
    filter: false
  },
  {
    name: "GameSpot",
    category: "Games",
    url: "https://www.gamespot.com/feeds/game-news/",
    filter: false
  },
  {
    name: "Variety",
    category: "Cinema e séries",
    url: "https://variety.com/feed/",
    filter: true
  }
];

function decode(value = "") {
  return String(value)
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
    .replace(/<[^>]*>/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)))
    .replace(/\s+/g, " ")
    .trim();
}

function tag(block, name) {
  const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const match = block.match(new RegExp(
    `<${escaped}(?:\\s[^>]*)?>([\\s\\S]*?)<\\/${escaped}\\s*>`,
    "i"
  ));
  return match ? match[1] : "";
}

function attr(block, name) {
  const match = block.match(new RegExp(
    `\\b${name}\\s*=\\s*["']([^"']+)["']`, "i"
  ));
  return match ? match[1] : "";
}

function getImage(block) {
  const media = block.match(/<(?:media:content|media:thumbnail)[^>]*>/i);
  if (media) {
    const url = attr(media[0], "url");
    if (url) return url;
  }

  const enclosure = block.match(/<enclosure[^>]*>/i);
  if (enclosure) {
    const url = attr(enclosure[0], "url");
    if (url && /image/i.test(attr(enclosure[0], "type"))) return url;
  }

  const html = tag(block, "content:encoded") ||
               tag(block, "description") ||
               tag(block, "summary");
  const image = html.match(/<img[^>]+src=["']([^"']+)["']/i);
  return image ? image[1] : null;
}

function parseFeed(xml, source) {
  const blocks = xml.match(/<(item|entry)(?:\s[^>]*)?>[\s\S]*?<\/\1\s*>/gi) || [];

  return blocks.map(block => {
    const title = decode(tag(block, "title"));
    const description = decode(
      tag(block, "content:encoded") ||
      tag(block, "description") ||
      tag(block, "summary")
    );

    let url = decode(tag(block, "link"));
    if (!url) {
      const link = block.match(/<link[^>]+href=["']([^"']+)["']/i);
      if (link) url = link[1];
    }

    const date = decode(
      tag(block, "pubDate") ||
      tag(block, "published") ||
      tag(block, "updated") ||
      tag(block, "dc:date")
    );

    if (!title || !/^https?:\/\//i.test(url)) return null;

    return {
      title,
      url,
      date: date && !Number.isNaN(Date.parse(date))
        ? new Date(date).toISOString() : null,
      description: description.slice(0, 400),
      image: getImage(block),
      source: source.name,
      category: source.category
    };
  }).filter(Boolean);
}

function relevant(item) {
  return /film|movie|cinema|series|tv|streaming|marvel|dc comics|comic|animation|animated|hollywood|netflix|disney|warner|superhero|super-her[oó]i|ator|atriz|diretor|bilheteria|s[eé]rie/i
    .test(item.title + " " + item.description);
}

module.exports = async (req, res) => {
  res.setHeader("Cache-Control", "s-maxage=900, stale-while-revalidate=3600");
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "GET, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type");

  if (req.method === "OPTIONS") {
    return res.status(204).end();
  }

  if (req.method !== "GET") {
    res.setHeader("Allow", "GET");
    return res.status(405).json({ error: "Método não permitido." });
  }

  const results = await Promise.allSettled(
    SOURCES.map(async source => {
      const response = await fetch(source.url, {
        headers: { "User-Agent": "OrbitaGeek/1.0" },
        signal: AbortSignal.timeout(9000)
      });

      if (!response.ok) throw new Error(source.name + ": HTTP " + response.status);

      const xml = await response.text();
      let items = parseFeed(xml, source);

      if (source.filter) items = items.filter(relevant);
      return items.slice(0, 15);
    })
  );

  const items = results
    .filter(result => result.status === "fulfilled")
    .flatMap(result => result.value);

  const unique = new Map();

  for (const item of items) {
    const key = item.url.split("?")[0].replace(/\/$/, "").toLowerCase();
    if (!unique.has(key)) unique.set(key, item);
  }

  const sorted = [...unique.values()]
    .sort((a, b) => (Date.parse(b.date) || 0) - (Date.parse(a.date) || 0));

  const categories = new Map();

  for (const item of sorted) {
    const category = item.category || "Outras";
    if (!categories.has(category)) categories.set(category, []);
    if (categories.get(category).length < 10) {
      categories.get(category).push(item);
    }
  }

  const news = [...categories.values()]
    .flat()
    .sort((a, b) => (Date.parse(b.date) || 0) - (Date.parse(a.date) || 0))
    .slice(0, 50);

  if (!news.length) {
    return res.status(502).json({
      error: "Não foi possível obter notícias das fontes.",
      items: []
    });
  }

  return res.status(200).json({
    updatedAt: new Date().toISOString(),
    items: news,
    sources: results.filter(r => r.status === "fulfilled").length
  });
};
