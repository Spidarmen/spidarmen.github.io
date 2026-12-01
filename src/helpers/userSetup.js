const fs = require("fs");
const path = require("path");

// Patch filetreeUtils.getFileTree at module load time (before eleventyComputed.js destructures it)
// so the Home page (permalink === "/" or Home.md) always sorts above folders in the sidebar.
try {
  const filetreeUtils = require("./filetreeUtils");
  if (
    filetreeUtils &&
    typeof filetreeUtils.getFileTree === "function" &&
    !filetreeUtils._homeSortPatched
  ) {
    const origGetFileTree = filetreeUtils.getFileTree;
    filetreeUtils.getFileTree = function (data) {
      const tree = origGetFileTree(data);
      if (!tree || typeof tree !== "object") return tree;
      const homeKeys = [];
      const otherKeys = [];
      for (const key of Object.keys(tree)) {
        const item = tree[key];
        if (
          item &&
          item.isNote &&
          (item.permalink === "/" || key.toLowerCase() === "home.md")
        ) {
          item.pinned = true;
          homeKeys.push(key);
        } else {
          otherKeys.push(key);
        }
      }
      if (homeKeys.length === 0) return tree;
      const reordered = {};
      for (const k of [...homeKeys, ...otherKeys]) {
        reordered[k] = tree[k];
      }
      return reordered;
    };
    filetreeUtils._homeSortPatched = true;
  }
} catch {
  // ignore if filetreeUtils is unavailable
}

const IMAGE_EXT_REGEX = /\.(jpe?g|png|gif|webp|svg|avif)$/i;

const escapeHtml = (str) =>
  String(str ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");

function collectSiteImages() {
  const results = [];
  const userImgRoot = path.resolve("./src/site/img/user");
  const walk = (dir, relPrefix) => {
    if (!fs.existsSync(dir)) return;
    let entries = [];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      const fullPath = path.join(dir, entry.name);
      const relPath = relPrefix ? `${relPrefix}/${entry.name}` : entry.name;
      if (entry.isDirectory()) {
        walk(fullPath, relPath);
      } else if (entry.isFile() && IMAGE_EXT_REGEX.test(entry.name)) {
        const ext = path.extname(entry.name);
        const baseNoExt = entry.name.slice(0, entry.name.length - ext.length);
        results.push({
          fullPath,
          relPath,
          url: `/img/user/${relPath
            .split("/")
            .map((seg) => encodeURIComponent(seg))
            .join("/")}`,
          fileNameLower: entry.name.toLowerCase(),
          relPathLower: relPath.toLowerCase(),
          baseNoExtLower: baseNoExt.toLowerCase(),
        });
      }
    }
  };
  walk(userImgRoot, "");
  return results;
}

function resolveSiteImageUrl(rawRef, siteImages) {
  if (!rawRef || typeof rawRef !== "string") return null;
  let cleaned = rawRef
    .trim()
    .replace(/^!?\[\[|\]\]$/g, "")
    .split("|")[0]
    .split("#")[0]
    .trim();
  if (!cleaned || cleaned.toLowerCase() === "template.png") return null;
  if (/^https?:\/\//i.test(cleaned)) return cleaned;

  try {
    cleaned = decodeURIComponent(cleaned);
  } catch {
    // keep as-is if malformed URI
  }

  const normalized = cleaned
    .replace(/\\/g, "/")
    .replace(/^\/+/, "")
    .replace(/^src\/site\//i, "")
    .replace(/^img\/user\//i, "");
  const normalizedLower = normalized.toLowerCase();
  const baseLower = path.posix.basename(normalized).toLowerCase();

  // 1. Exact relative path match under src/site/img/user/
  const exactMatch = siteImages.find((img) => img.relPathLower === normalizedLower);
  if (exactMatch) return exactMatch.url;

  // 2. Match under Resources/<normalized>
  const resMatch = siteImages.find(
    (img) => img.relPathLower === `resources/${normalizedLower}`
  );
  if (resMatch) return resMatch.url;

  // 3. Match by filename anywhere in src/site/img/user/
  const fileMatch = siteImages.find((img) => img.fileNameLower === baseLower);
  if (fileMatch) return fileMatch.url;

  // 4. Direct check under ./src/site/ in case it lives in /img/ outside /img/user/
  const directSiteCheck = path.resolve("./src/site", normalized);
  if (fs.existsSync(directSiteCheck) && fs.statSync(directSiteCheck).isFile()) {
    return (
      "/" +
      normalized
        .split("/")
        .map((seg) => encodeURIComponent(seg))
        .join("/")
    );
  }

  return null;
}

function findCooklangRecipeImages(candidateNames, siteImages) {
  let mainImageUrl = null;
  const stepImages = new Map();
  const lowerCandidates = Array.from(candidateNames)
    .map((n) => (n || "").trim().toLowerCase())
    .filter(Boolean);

  for (const img of siteImages) {
    for (const cand of lowerCandidates) {
      if (img.baseNoExtLower === cand) {
        if (!mainImageUrl) mainImageUrl = img.url;
      } else if (img.baseNoExtLower.startsWith(cand + ".")) {
        const suffix = img.baseNoExtLower.slice(cand.length + 1);
        if (/^\d+$/.test(suffix)) {
          const stepNum = parseInt(suffix, 10);
          if (stepNum > 0 && !stepImages.has(stepNum)) {
            stepImages.set(stepNum, img.url);
          }
        }
      }
    }
  }
  return { mainImageUrl, stepImages };
}

function parseAmount(raw) {
  if (!raw) return { qty: null, qtyText: "", unit: "" };
  const [valPart, unitPart] = raw.split("%").map((s) => s.trim());
  let numeric = null;
  const mixed = valPart.match(/^(\d+)\s+(\d+)\/(\d+)$/);
  const frac = valPart.match(/^(\d+)\/(\d+)$/);
  if (mixed && Number(mixed[3]) !== 0) {
    numeric = Number(mixed[1]) + Number(mixed[2]) / Number(mixed[3]);
  } else if (frac && Number(frac[2]) !== 0) {
    numeric = Number(frac[1]) / Number(frac[2]);
  } else if (/^\d+(\.\d+)?$/.test(valPart)) {
    numeric = parseFloat(valPart);
  }
  return {
    qty: numeric,
    qtyText: valPart,
    unit: unitPart || "",
  };
}

function formatQtyDisplay(qty, qtyText, unit) {
  const amt =
    qtyText || (qty != null ? String(Math.round(qty * 100) / 100) : "");
  return [amt, unit].filter(Boolean).join(" ");
}

function parseTimerSeconds(qtyText, unit) {
  const u = (unit || "").toLowerCase();
  let mult = 60;
  if (/^(s|sec|secs|second|seconds)$/.test(u)) mult = 1;
  else if (/^(h|hr|hrs|hour|hours)$/.test(u)) mult = 3600;
  const range = (qtyText || "").match(
    /^(\d+(?:\.\d+)?)\s*[-–—]\s*(\d+(?:\.\d+)?)$/
  );
  if (range) {
    return {
      minSec: Math.round(parseFloat(range[1]) * mult),
      maxSec: Math.round(parseFloat(range[2]) * mult),
    };
  }
  const num = parseFloat(qtyText);
  if (!isNaN(num) && num > 0) {
    const s = Math.round(num * mult);
    return { minSec: s, maxSec: s };
  }
  return null;
}

function formatSeconds(sec) {
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = sec % 60;
  if (h > 0)
    return `${h}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
  if (m > 0) return `${m}:${String(s).padStart(2, "0")}`;
  return `${s}s`;
}

function renderInlineLinksAndImages(text, siteImages) {
  const pattern =
    /!\[\[([^\]]+?)\]\]|\[\[([^\]]+?)\]\]|!\[([^\]]*)\]\(([^)]+)\)|\[([^\]]+)\]\((https?:\/\/[^\s)]+|\/img\/user\/[^\s)]+)\)/g;
  let result = "";
  let lastIdx = 0;
  for (const match of text.matchAll(pattern)) {
    if (match.index > lastIdx) {
      result += escapeHtml(text.slice(lastIdx, match.index));
    }
    if (match[1] !== undefined) {
      const inner = match[1].replace(/\\\|/g, "|").split("|")[0].trim();
      const resolvedUrl = resolveSiteImageUrl(inner, siteImages);
      if (resolvedUrl) {
        result += `<figure class="cook-step-image"><img src="${escapeHtml(
          resolvedUrl
        )}" alt="${escapeHtml(inner)}" loading="lazy"/></figure>`;
      }
    } else if (match[2] !== undefined) {
      const normalized = match[2].replace(/\\\|/g, "|");
      const targetPart = normalized.split("|")[0].trim();
      if (/\.(mp4|webm|mov|m4v|ogv)$/i.test(targetPart)) {
        const label = normalized.split("|")[1] || targetPart;
        result += `<span class="cook-ref-missing">${escapeHtml(label)}</span>`;
      } else if (IMAGE_EXT_REGEX.test(targetPart)) {
        const resolvedUrl = resolveSiteImageUrl(targetPart, siteImages);
        if (resolvedUrl) {
          result += `<figure class="cook-step-image"><img src="${escapeHtml(
            resolvedUrl
          )}" alt="${escapeHtml(targetPart)}" loading="lazy"/></figure>`;
        }
      } else {
        result += normalized.includes("|")
          ? `[[${normalized}]]`
          : `[[${normalized}|${normalized}]]`;
      }
    } else if (match[3] !== undefined) {
      const alt = match[3].replace(/\\\|/g, "|").split("|")[0];
      const rawSrc = match[4];
      const resolvedUrl = resolveSiteImageUrl(rawSrc, siteImages);
      if (resolvedUrl) {
        result += `<figure class="cook-step-image"><img src="${escapeHtml(
          resolvedUrl
        )}" alt="${escapeHtml(alt)}" loading="lazy"/></figure>`;
      }
    } else if (match[5] !== undefined) {
      const linkLabel = match[5];
      const linkHref = match[6];
      if (linkHref.startsWith("/img/user/") && IMAGE_EXT_REGEX.test(linkHref)) {
        const resolvedUrl = resolveSiteImageUrl(linkHref, siteImages);
        if (resolvedUrl) {
          result += `<figure class="cook-step-image"><img src="${escapeHtml(
            resolvedUrl
          )}" alt="${escapeHtml(linkLabel)}" loading="lazy"/></figure>`;
        }
      } else {
        result += `<a href="${escapeHtml(
          linkHref
        )}" target="_blank" rel="noopener noreferrer">${escapeHtml(
          linkLabel
        )}</a>`;
      }
    }
    lastIdx = match.index + match[0].length;
  }
  if (lastIdx < text.length) {
    result += escapeHtml(text.slice(lastIdx));
  }
  return result;
}

function tokenizeStep(text) {
  const tokens = [];
  const tokenRegex =
    /(~)(?:([^@&~#{}\n[\]]*?)\{([^}]*)\}|([\p{L}\p{N}][\p{L}\p{N}\p{M}_-]*))|(@\??|&|#\??)(?:([^@&~#{}\n[\]]+?)\{([^}]*)\}(?:\(([^)]*)\))?|([\p{L}\p{N}][\p{L}\p{N}\p{M}_-]*))/gu;
  let lastIndex = 0;
  for (const match of text.matchAll(tokenRegex)) {
    if (match.index > lastIndex) {
      tokens.push({ type: "text", value: text.slice(lastIndex, match.index) });
    }
    if (match[1] === "~") {
      const name = (match[2] || match[4] || "").trim();
      const rawAmount = match[3] !== undefined ? match[3].trim() : "";
      const { qty, qtyText, unit } = parseAmount(rawAmount);
      tokens.push({ type: "timer", name, qty, qtyText, unit });
    } else {
      const sigil = match[5];
      const optional = sigil.endsWith("?");
      const baseSigil = sigil[0];
      const name = (match[6] || match[9] || "").trim();
      const rawAmount = match[7] !== undefined ? match[7].trim() : "";
      const note = match[8] !== undefined ? match[8].trim() : "";
      const { qty, qtyText, unit } = parseAmount(rawAmount);

      if (baseSigil === "@" || baseSigil === "&") {
        tokens.push({
          type: "ingredient",
          name,
          qty,
          qtyText,
          unit,
          note,
          optional,
          isRef: baseSigil === "&",
        });
      } else if (baseSigil === "#") {
        tokens.push({ type: "cookware", name, qty, qtyText, unit, optional });
      }
    }
    lastIndex = match.index + match[0].length;
  }
  if (lastIndex < text.length) {
    tokens.push({ type: "text", value: text.slice(lastIndex) });
  }
  return tokens;
}

function renderCooklangRecipe(src, env) {
  const siteImages = collectSiteImages();
  const props = env?.["dg-note-properties"] || {};
  const title = props.title || env?.title || "Recipe";
  const description = props.description || "";
  const source = props.source || "";
  const servings = parseInt(props.servings, 10) || 1;
  const tags = (props.tags || env?.tags || []).filter(
    (t) => t !== "gardenEntry" && t !== "note"
  );

  // Candidate recipe basenames (from inputPath filename and frontmatter title)
  const candidateNames = new Set([title]);
  if (env?.page?.inputPath) {
    candidateNames.add(
      path.basename(env.page.inputPath, path.extname(env.page.inputPath))
    );
  }
  if (env?.page?.fileSlug) {
    candidateNames.add(env.page.fileSlug);
  }

  const { mainImageUrl: autoMainImage, stepImages } = findCooklangRecipeImages(
    candidateNames,
    siteImages
  );

  if (props.stepImages && typeof props.stepImages === "object") {
    for (const [k, v] of Object.entries(props.stepImages)) {
      const stepNum = parseInt(k, 10);
      const resolved = resolveSiteImageUrl(v, siteImages);
      if (stepNum > 0 && resolved && !stepImages.has(stepNum)) {
        stepImages.set(stepNum, resolved);
      }
    }
  }

  // Resolve cover image from frontmatter (cover or image), falling back to Cooklang convention image
  const rawCover = props.cover || props.image || env?.cover || env?.image;
  let coverUrl = resolveSiteImageUrl(rawCover, siteImages) || autoMainImage;

  // Strip comments
  const cleaned = src.replace(/\[-.*?-\]/gs, "").replace(/^--.*$/gm, "");

  // Split into blocks by blank lines or section headers
  const lines = cleaned.split(/\r?\n/);
  const blocks = [];
  let currentParagraph = [];

  const flushParagraph = () => {
    if (currentParagraph.length > 0) {
      blocks.push({
        type: "paragraph",
        text: currentParagraph.join("\n").trim(),
      });
      currentParagraph = [];
    }
  };

  for (const rawLine of lines) {
    const trimmed = rawLine.trim();
    if (!trimmed) {
      flushParagraph();
      continue;
    }
    const sectionMatch = trimmed.match(/^=+\s*(.*?)\s*=*$/);
    if (sectionMatch) {
      flushParagraph();
      blocks.push({ type: "section", name: sectionMatch[1].trim() });
      continue;
    }
    if (trimmed.startsWith(">>")) {
      flushParagraph();
      continue;
    }
    if (trimmed.startsWith(">")) {
      flushParagraph();
      blocks.push({ type: "note", text: trimmed.replace(/^>\s?/, "") });
      continue;
    }
    currentParagraph.push(rawLine);
  }
  flushParagraph();

  const ingredientMap = new Map();
  const cookwareSet = new Map();
  let totalTimerSeconds = 0;
  const sections = [{ name: null, entries: [] }];

  const normalizeUnit = (u) => (u || "").trim().toLowerCase().replace(/s$/, "");

  const recordIngredient = (tok) => {
    if (tok.isRef) return;
    const key = tok.name.toLowerCase();
    let entry = ingredientMap.get(key);
    if (!entry) {
      entry = {
        name: tok.name,
        optional: tok.optional,
        buckets: [],
        textParts: [],
        preps: new Map(),
      };
      ingredientMap.set(key, entry);
    }
    const disp = formatQtyDisplay(tok.qty, tok.qtyText, tok.unit);
    if (tok.qty != null) {
      const uKey = normalizeUnit(tok.unit);
      const existing = entry.buckets.find((b) => b.uKey === uKey);
      if (existing) {
        existing.sum += tok.qty;
      } else {
        entry.buckets.push({
          uKey,
          sum: tok.qty,
          unitDisplay: tok.unit || "",
        });
      }
    } else if (disp) {
      entry.textParts.push(disp);
    }
    if (tok.note) {
      const prev = entry.preps.get(tok.note) || [];
      if (disp) prev.push(disp);
      entry.preps.set(tok.note, prev);
    }
  };

  for (const block of blocks) {
    if (block.type === "section") {
      sections.push({ name: block.name, entries: [] });
    } else if (block.type === "note") {
      sections[sections.length - 1].entries.push({
        type: "note",
        text: block.text,
      });
    } else if (block.type === "paragraph") {
      // Check if paragraph is a standalone image embed (![[...]] or ![...](...) or [label](/img/user/...))
      const standaloneImgMatch = block.text.match(
        /^(?:!\[\[([^\]]+?)\]\]|!\[([^\]]*)\]\(([^)]+)\)|\[([^\]]*)\]\((\/img\/user\/[^)]+)\))\s*$/
      );
      if (standaloneImgMatch) {
        const rawTarget =
          standaloneImgMatch[1] ||
          standaloneImgMatch[3] ||
          standaloneImgMatch[5];
        const resolvedImg = resolveSiteImageUrl(rawTarget, siteImages);
        if (resolvedImg) {
          const curEntries = sections[sections.length - 1].entries;
          const lastStep = [...curEntries]
            .reverse()
            .find((e) => e.type === "step");
          if (!coverUrl) {
            coverUrl = resolvedImg;
          } else if (lastStep) {
            lastStep.extraImages = lastStep.extraImages || [];
            if (!lastStep.extraImages.includes(resolvedImg)) {
              lastStep.extraImages.push(resolvedImg);
            }
          }
        }
        continue;
      }

      // Skip standalone video wikilinks (e.g. [[Sheetpan Doner Kebab.mp4]])
      if (/^\[\[[^\]]+?\.(mp4|webm|mov|m4v|ogv)(?:\\?\|[^\]]*)?\]\]$/i.test(block.text)) {
        continue;
      }

      const tokens = tokenizeStep(block.text);
      for (const tok of tokens) {
        if (tok.type === "ingredient") {
          recordIngredient(tok);
        } else if (tok.type === "cookware") {
          const cwKey = tok.name.toLowerCase();
          if (!cookwareSet.has(cwKey)) {
            cookwareSet.set(cwKey, {
              name: tok.name,
              disp: formatQtyDisplay(tok.qty, tok.qtyText, tok.unit),
            });
          }
        } else if (tok.type === "timer") {
          const dur = parseTimerSeconds(tok.qtyText, tok.unit);
          if (dur) totalTimerSeconds += dur.maxSec;
        }
      }
      sections[sections.length - 1].entries.push({
        type: "step",
        tokens,
        extraImages: [],
      });
    }
  }

  // Build pills
  const pillsHtml = [];
  if (totalTimerSeconds > 0) {
    const mins = Math.round(totalTimerSeconds / 60);
    const h = Math.floor(mins / 60);
    const m = mins % 60;
    const timeLabel =
      h > 0 ? (m > 0 ? `${h} h ${m} min` : `${h} h`) : `${m} min`;
    pillsHtml.push(
      `<span class="cook-pill"><span class="cook-pill-icon" aria-hidden="true">⏱</span> ${escapeHtml(
        timeLabel
      )}</span>`
    );
  }
  if (source) {
    const isUrl = /^https?:\/\//i.test(source.trim());
    if (isUrl) {
      pillsHtml.push(
        `<a class="cook-pill" href="${escapeHtml(
          source
        )}" target="_blank" rel="noopener noreferrer"><span class="cook-pill-icon" aria-hidden="true">↗</span> ${escapeHtml(
          source
        )}</a>`
      );
    } else {
      pillsHtml.push(
        `<span class="cook-pill"><span class="cook-pill-icon" aria-hidden="true">↗</span> ${escapeHtml(
          source
        )}</span>`
      );
    }
  }
  for (const tag of tags) {
    pillsHtml.push(
      `<span class="cook-pill cook-pill-tag">#${escapeHtml(tag)}</span>`
    );
  }

  // Build Ingredients HTML
  const ingRowsHtml = [];
  for (const ing of ingredientMap.values()) {
    const bucketStrings = ing.buckets.map((b) => {
      const rounded = String(Math.round(b.sum * 100) / 100);
      return b.unitDisplay ? `${rounded} ${b.unitDisplay}` : rounded;
    });
    const totalDisp = [...bucketStrings, ...ing.textParts].join(" + ");
    const singleBucket =
      ing.buckets.length === 1 && ing.textParts.length === 0
        ? ing.buckets[0]
        : null;
    const baseQtyAttr = singleBucket
      ? ` data-base-qty="${singleBucket.sum}" data-unit="${escapeHtml(
          singleBucket.unitDisplay
        )}"`
      : "";
    const qtySpan = totalDisp
      ? `<span class="cook-ing-qty"${baseQtyAttr}>${escapeHtml(
          totalDisp
        )}</span>`
      : "";

    const prepEntries = Array.from(ing.preps.entries());
    const displayName = ing.optional ? `${ing.name} (optional)` : ing.name;

    let contentHtml = "";
    if (prepEntries.length > 1) {
      const prepItems = prepEntries
        .map(([pName, pQtys]) => {
          const pDisp = pQtys.join(" + ");
          return `<li class="cook-ing-prep"><span class="cook-ing-prep-name">${escapeHtml(
            pName
          )}</span>${
            pDisp
              ? ` <span class="cook-ing-prep-qty">${escapeHtml(pDisp)}</span>`
              : ""
          }</li>`;
        })
        .join("");
      contentHtml = `<details class="cook-ing-details"><summary class="cook-ing-main"><span class="cook-ing-name">${escapeHtml(
        displayName
      )}</span> ${qtySpan} <span class="cook-ing-disclosure-icon" aria-hidden="true"></span></summary><ul class="cook-ing-prep-list">${prepItems}</ul></details>`;
    } else {
      const singlePrep =
        prepEntries.length === 1
          ? ` <span class="cook-ing-single-prep">— ${escapeHtml(
              prepEntries[0][0]
            )}</span>`
          : "";
      contentHtml = `<div class="cook-ing-main"><span class="cook-ing-name">${escapeHtml(
        displayName
      )}${singlePrep}</span> ${qtySpan}</div>`;
    }

    ingRowsHtml.push(
      `<li class="cook-ing"><label class="cook-ing-checkbox-hit"><input class="cook-ing-checkbox" type="checkbox" aria-label="Check ${escapeHtml(
        ing.name
      )}"/></label><div class="cook-ing-content">${contentHtml}</div></li>`
    );
  }

  const ingredientsSectionHtml = ingRowsHtml.length
    ? `<section class="cook-ingredients" id="cook-ingredients"><h2 class="cook-section-title">Ingredients</h2><ul class="cook-ing-list">${ingRowsHtml.join(
        ""
      )}</ul></section>`
    : "";

  // Build Cookware HTML
  const cwRowsHtml = Array.from(cookwareSet.values()).map(
    (cw) =>
      `<li class="cook-cookware-item">${
        cw.disp
          ? `<span class="amount cook-cookware-amount">${escapeHtml(
              cw.disp
            )}</span> `
          : ""
      }<span class="cook-cookware-name">${escapeHtml(cw.name)}</span></li>`
  );
  const cookwareSectionHtml = cwRowsHtml.length
    ? `<section class="cook-cookware"><h2 class="cook-section-title">Cookware</h2><ul class="cook-cookware-list">${cwRowsHtml.join(
        ""
      )}</ul></section>`
    : "";

  // Build Method Steps HTML
  let stepCounter = 0;
  const sectionsHtml = [];
  for (const sec of sections) {
    if (!sec.name && sec.entries.length === 0) continue;
    if (sec.name) {
      sectionsHtml.push(
        `<h3 class="cook-section-band">${escapeHtml(sec.name)}</h3>`
      );
    }
    for (const entry of sec.entries) {
      if (entry.type === "note") {
        sectionsHtml.push(
          `<aside class="cook-note"><span class="cook-note-icon" aria-hidden="true">💡</span> <span class="cook-note-text">${renderInlineLinksAndImages(
            entry.text,
            siteImages
          )}</span></aside>`
        );
        continue;
      }
      stepCounter++;
      const partsHtml = entry.tokens
        .map((tok) => {
          if (tok.type === "text") {
            return renderInlineLinksAndImages(tok.value, siteImages);
          }
          if (tok.type === "ingredient") {
            const disp = formatQtyDisplay(tok.qty, tok.qtyText, tok.unit);
            const prepHtml = tok.note
              ? `<span class="cook-ig-prep">, ${escapeHtml(tok.note)}</span>`
              : "";
            const baseAttr =
              tok.qty != null
                ? ` data-base-qty="${tok.qty}" data-unit="${escapeHtml(
                    tok.unit
                  )}" data-inline-qty="true"`
                : "";
            const amtHtml = disp
              ? ` <span class="cook-amt"${baseAttr}>(${escapeHtml(
                  disp
                )})</span>`
              : "";
            return `<span class="cook-ig cook-ig-hl">${escapeHtml(
              tok.name
            )}${prepHtml}${amtHtml}</span>`;
          }
          if (tok.type === "cookware") {
            return `<span class="cook-cw cook-cw-hl">${escapeHtml(
              tok.name
            )}</span>`;
          }
          if (tok.type === "timer") {
            const dur = parseTimerSeconds(tok.qtyText, tok.unit);
            const label =
              dur && dur.minSec !== dur.maxSec
                ? `${formatSeconds(dur.minSec)}–${formatSeconds(dur.maxSec)}`
                : dur
                ? formatSeconds(dur.minSec)
                : formatQtyDisplay(tok.qty, tok.qtyText, tok.unit);
            const secVal = dur ? dur.maxSec : 0;
            const timerNameHtml = tok.name
              ? ` <span class="cook-timer-name">${escapeHtml(tok.name)}</span>`
              : "";
            return `<span class="cook-timer-range-anchor"><span class="cook-timer-chip" data-timer-seconds="${secVal}" data-timer-label="${escapeHtml(
              label
            )}"><button type="button" class="cook-timer-reset-btn" style="display:none" aria-label="Reset timer">↺</button><button type="button" class="cook-timer-btn"><span class="cook-timer-icon" aria-hidden="true">⏱</span> <span class="cook-amt amount">${escapeHtml(
              label
            )}</span>${timerNameHtml}</button></span></span>`;
          }
          return "";
        })
        .join("");

      const stepImgList = [...(entry.extraImages || [])];
      const autoStepImg = stepImages.get(stepCounter);
      if (autoStepImg && !stepImgList.includes(autoStepImg)) {
        stepImgList.push(autoStepImg);
      }
      const stepImgsHtml = stepImgList
        .map(
          (imgUrl) =>
            `<figure class="cook-step-image"><img src="${escapeHtml(
              imgUrl
            )}" alt="${escapeHtml(
              title
            )} step ${stepCounter}" loading="lazy"/></figure>`
        )
        .join("");

      sectionsHtml.push(
        `<article class="cook-step cook-step-trackable" data-step-index="${stepCounter}"><button type="button" class="cook-step-toggle cook-step-n" aria-label="Mark step ${stepCounter} as current">${stepCounter}.</button> <div class="cook-step-bodywrap"><div class="cook-step-text">${partsHtml}</div>${stepImgsHtml}</div></article>`
      );
    }
  }

  const heroImageHtml = coverUrl
    ? `<figure class="cook-hero-image"><img src="${escapeHtml(
        coverUrl
      )}" alt="${escapeHtml(title)} recipe"/></figure>`
    : "";

  return `<div class="cook-preview-view cook-rich" data-base-servings="${servings}">
  <header class="cook-hero">
    <div class="cook-hero-body">
      <h1 class="cook-hero-title">${escapeHtml(title)}</h1>
      ${
        description
          ? `<p class="cook-hero-desc">${escapeHtml(description)}</p>`
          : ""
      }
      ${
        pillsHtml.length
          ? `<div class="cook-pills" aria-label="Recipe information">${pillsHtml.join(
              " "
            )}</div>`
          : ""
      }
    </div>
    ${heroImageHtml}
  </header>
  <div class="cook-cols">
    <aside class="cook-aside" aria-label="Recipe ingredients and equipment">
      ${ingredientsSectionHtml}
      ${cookwareSectionHtml}
    </aside>
    <main class="cook-main">
      <section class="cook-steps" id="cook-steps">
        <h2 class="cook-section-title">Method</h2>
        ${sectionsHtml.join("\n")}
      </section>
    </main>
  </div>
</div>`;
}

function userMarkdownSetup(md) {
  const defaultRender = md.render.bind(md);
  md.render = function (src, env) {
    const props = env?.["dg-note-properties"];
    const isRecipe =
      props?.recipe === true ||
      (Array.isArray(env?.tags) && env.tags.includes("recipe"));
    if (isRecipe && typeof src === "string") {
      return renderCooklangRecipe(src, env);
    }
    return defaultRender(src, env);
  };
}

function userEleventySetup(eleventyConfig) {
  // Prevent @11ty/eleventy-img unawaited Image() promise rejections from crashing the build if an image is missing
  if (!process._cooklangUnhandledRejectionInstalled) {
    process._cooklangUnhandledRejectionInstalled = true;
    process.on("unhandledRejection", (err) => {
      const msg = String(err?.message || err || "");
      if (
        msg.includes("Input file is missing") ||
        msg.includes("Input file contains unsupported image format") ||
        msg.includes("VipsJpeg")
      ) {
        console.warn("[cooklang] Ignored image optimization warning:", msg);
        return;
      }
      throw err;
    });
  }
}

exports.userMarkdownSetup = userMarkdownSetup;
exports.userEleventySetup = userEleventySetup;
