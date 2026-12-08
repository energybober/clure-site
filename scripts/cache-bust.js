const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '..');
const ignoredDirectories = new Set(['.git', 'node_modules', 'build', 'dist']);
const htmlFiles = [];

function collectHtmlFiles(directory) {
  for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
    const entryPath = path.join(directory, entry.name);

    if (entry.isDirectory()) {
      if (!ignoredDirectories.has(entry.name)) {
        collectHtmlFiles(entryPath);
      }
    } else if (entry.isFile() && entry.name.endsWith('.html')) {
      htmlFiles.push(entryPath);
    }
  }
}

function addVersion(href, version) {
  const fragmentIndex = href.indexOf('#');
  const fragment = fragmentIndex === -1 ? '' : href.slice(fragmentIndex);
  const withoutFragment = fragmentIndex === -1 ? href : href.slice(0, fragmentIndex);
  const queryIndex = withoutFragment.indexOf('?');
  const pathname = queryIndex === -1
    ? withoutFragment
    : withoutFragment.slice(0, queryIndex);
  const query = queryIndex === -1
    ? ''
    : withoutFragment.slice(queryIndex + 1);
  const parameters = new URLSearchParams(query);

  parameters.set('v', version);

  return `${pathname}?${parameters.toString()}${fragment}`;
}

function getLocalStylesheetPath(htmlPath, href) {
  if (/^(?:[a-z][a-z\d+.-]*:|\/\/)/i.test(href)) {
    return null;
  }

  const pathname = href.split(/[?#]/, 1)[0];
  if (!pathname.toLowerCase().endsWith('.css')) {
    return null;
  }

  let stylesheetPath;
  try {
    const decodedPath = decodeURIComponent(pathname);
    stylesheetPath = decodedPath.startsWith('/')
      ? path.resolve(root, decodedPath.slice(1))
      : path.resolve(path.dirname(htmlPath), decodedPath);
  } catch (error) {
    throw new Error(`Invalid stylesheet URL "${href}" in ${htmlPath}`, {
      cause: error,
    });
  }

  const relativePath = path.relative(root, stylesheetPath);
  if (relativePath.startsWith('..') || path.isAbsolute(relativePath)) {
    throw new Error(`Stylesheet URL "${href}" escapes the site root in ${htmlPath}`);
  }

  if (!fs.existsSync(stylesheetPath) || !fs.statSync(stylesheetPath).isFile()) {
    throw new Error(`Stylesheet "${href}" referenced by ${htmlPath} was not found`);
  }

  return stylesheetPath;
}

collectHtmlFiles(root);

let stylesheetsProcessed = 0;
let htmlFilesChanged = 0;
const checkOnly = process.argv.includes('--check');

for (const htmlPath of htmlFiles) {
  const originalHtml = fs.readFileSync(htmlPath, 'utf8');
  const updatedHtml = originalHtml.replace(/<link\b[^>]*>/gi, (tag) => {
    const relMatch = tag.match(/\brel\s*=\s*(["'])(.*?)\1/i);
    const hrefMatch = tag.match(/\bhref\s*=\s*(["'])(.*?)\1/i);

    if (!relMatch || !hrefMatch || !relMatch[2].toLowerCase().split(/\s+/).includes('stylesheet')) {
      return tag;
    }

    const stylesheetPath = getLocalStylesheetPath(htmlPath, hrefMatch[2]);
    if (!stylesheetPath) {
      return tag;
    }

    const version = crypto
      .createHash('sha256')
      .update(fs.readFileSync(stylesheetPath))
      .digest('hex')
      .slice(0, 12);
    const versionedHref = addVersion(hrefMatch[2], version);
    stylesheetsProcessed += 1;

    return tag.replace(
      /\b(href\s*=\s*)(["'])(.*?)\2/i,
      (_match, prefix, quote) => `${prefix}${quote}${versionedHref}${quote}`,
    );
  });

  if (updatedHtml !== originalHtml) {
    htmlFilesChanged += 1;
    if (!checkOnly) {
      fs.writeFileSync(htmlPath, updatedHtml);
    }
  }
}

console.log(
  `Cache-busted ${stylesheetsProcessed} local stylesheet link(s); ` +
  `${htmlFilesChanged} HTML file(s) ${checkOnly ? 'would change' : 'updated'}.`,
);
