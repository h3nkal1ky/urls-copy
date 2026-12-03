import { normalizeURL } from "./normalize.js";

const defaultTitle = "URL's copy · Copy all URLs";
let busy = false;
let resetStatus;

function showStatus(text, title) {
  return Promise.allSettled([
    browser.action.setBadgeText({ text }),
    browser.action.setTitle({ title }),
  ]);
}

async function copySnapshot() {
  let windows;
  try {
    windows = await browser.windows.getAll({ populate: true, windowTypes: ["normal"] });
  } catch {
    return ["!", "URL's copy · Не удалось получить вкладки"];
  }

  const urls = new Set();
  let skipped = 0;
  for (const window of windows) {
    if (window.incognito !== false || window.type !== "normal") continue;
    // Safari populates a window's tabs in tab-strip order, including pinned tabs.
    for (const tab of window.tabs ?? []) {
      if (tab.incognito !== false) continue;
      if (!tab.url) {
        skipped += 1;
        continue;
      }
      const url = normalizeURL(tab.url);
      if (url) urls.add(url);
    }
  }

  const skipStatus = skipped ? ` · без доступного URL: ${skipped}` : "";
  if (!urls.size) return ["!", `URL's copy · Нет доступных HTTP(S) URL${skipStatus}`];

  try {
    await navigator.clipboard.writeText([...urls].join("\n"));
  } catch {
    return ["!", "URL's copy · Не удалось записать в буфер обмена"];
  }
  return [String(urls.size), `URL's copy · Скопировано: ${urls.size}${skipStatus}`];
}

browser.action.onClicked.addListener(async (tab) => {
  if (busy || tab?.incognito === true) return;
  busy = true;
  clearTimeout(resetStatus);
  try {
    const [badge, title] = await copySnapshot();
    await showStatus(badge, title);
    resetStatus = setTimeout(() => void showStatus("", defaultTitle), 3000);
  } finally {
    busy = false;
  }
});
