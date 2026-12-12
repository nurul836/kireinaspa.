import { readFile, writeFile, mkdir } from 'node:fs/promises'
import { deploymentForMode } from './deployment.mjs'

const read = path => readFile(path, 'utf8')
const pages = JSON.parse(await read('src/pages.json'))
const legacy = JSON.parse(await read('scripts/legacy-routes.json'))
const hostinger = process.env.VITE_HOSTINGER === 'true'
const indexable = hostinger && process.env.KIREINA_INDEXABLE === 'true'
const deployment = deploymentForMode()
const canonical = new URL(deployment.canonical)
const base = deployment.base
const escape = value => value.replace(/[&<>"]/g, char => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[char]))
const hours = [
  {dayOfWeek:['Monday','Tuesday','Saturday','Sunday'],opens:'10:00',closes:'17:00'},
  {dayOfWeek:['Wednesday','Thursday'],opens:'10:00',closes:'20:00'},
  {dayOfWeek:['Friday'],opens:'09:00',closes:'20:00'},
].map(hours => ({'@type':'OpeningHoursSpecification',...hours}))
const jsonld = {'@context':'https://schema.org','@type':'BeautySalon',name:'Kireina Beauty & Spa',url:canonical.href,telephone:'+64 4 210 0667',email:'info@kireinaspa.co.nz',address:{'@type':'PostalAddress',streetAddress:'37A Victoria Street',addressLocality:'Petone, Lower Hutt',postalCode:'5012',addressCountry:'NZ'},openingHoursSpecification:hours}
const html = await read('dist/index.html')
const brand = 'Kireina Beauty & Spa | Petone'
const canonicalPath = (path) => new URL(path ? path + '/' : '', canonical).href
function render(path, name, description, image = 'hero') {
  const url = canonicalPath(path)
  const title = path ? name + ' | ' + brand : brand
  const metadata = [
    '<link rel="canonical" href="' + escape(url) + '">',
    '<meta name="description" content="' + escape(description) + '">',
    '<meta property="og:title" content="' + escape(title) + '">',
    '<meta property="og:description" content="' + escape(description) + '">',
    '<meta property="og:url" content="' + escape(url) + '">',
    '<meta property="og:type" content="website">',
    '<meta property="og:locale" content="en_NZ">',
    '<meta property="og:image" content="' + escape(new URL('images/' + image + '.webp', canonical).href) + '">',
    !path ? '<script type="application/ld+json">' + JSON.stringify(jsonld).replace(/</g,'\\u003c') + '</script>' : '',
  ].join('\n')
  const page = html.replace(/<title>[^<]*<\/title>/, () => '<title>' + escape(title) + '</title>')
    .replace('</head>', () => metadata + '\n</head>')
  const output = path ? page.replace(/<link rel="preload" as="image"[^>]+>\s*/, '') : page
  return indexable && path !== '404' ? output.replace('noindex, follow','index, follow') : output
}

const urls = []
const categories = JSON.parse(await read('src/categories.json'))
await writeFile('dist/index.html',render('',...pages[''],'authentic/kireina-relaxation-lounge-1920'))
urls.push(canonicalPath(''))
if (deployment.router === 'browser') {
  const routes = new Map(Object.entries(pages).filter(([path]) => path))
  routes.set('led-light-therapy', [...pages['led-light-therapy'], 'led-light-therapy'])
  for (const [path,title,image,description] of categories) routes.set(path,[title,description,image])
  let category
  const slug = value => value.normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase().replace(/[^a-z0-9]+/g,'-').replace(/^-|-$/g,'')
  for (const line of (await read('src/menu.txt')).trim().split(/\r?\n/)) {
    if (line.startsWith('[')) {
      category = categories.find(([id]) => id === line.slice(1,-1))
      continue
    }
    const [name, , , description] = line.split('|')
    const image = category[0] === 'massage' ? (name.startsWith('Hot Stone') ? 'massage-hot-stone' : name.includes('Scalp') ? 'massage-oil' : 'massage-back') : name.startsWith('Dermapen') ? 'dermapen-microneedling' : name.startsWith('Esthemax Custom Jelly Mask') ? 'jelly-mask-treatment' : category[2]
    routes.set('treatment/' + category[0] + '-' + slug(name), [name,description || category[3],image])
  }
  for (const [path, [name,description,image]] of routes) {
    if (path === '404') continue
    await mkdir('dist/' + path,{recursive:true})
    await writeFile('dist/' + path + '/index.html',render(path,name,description,image))
    urls.push(canonicalPath(path))
  }
  await writeFile('dist/404.html',render('404',...pages['404']))
  const redirects = Object.entries(legacy).map(([from,to]) => 'RewriteRule ^' + from + '/?$ /' + to + '/ [R=301,L]')
  await writeFile('dist/.htaccess',['DirectoryIndex index.html','ErrorDocument 404 /404.html','RewriteEngine On',
    'RewriteCond %{HTTP_HOST} ^www[.]kireinaspa[.]co[.]nz$ [NC]',
    'RewriteRule ^ https://kireinaspa.co.nz%{REQUEST_URI} [R=301,L]',
    ...redirects,
    'RewriteCond %{REQUEST_FILENAME} -f [OR]',
    'RewriteCond %{REQUEST_FILENAME} -d',
    'RewriteRule ^ - [L]',
    // Never return HTML for a missing script, image or API endpoint.
    'RewriteRule ^(?:assets|images|api)/ - [L]',
    'RewriteRule ^ index.html [L]',
    ''].join('\n'))
} else {
  const fallback = base + '#/404'
  const oldPaths = JSON.stringify(legacy)
  const script = 'const root=' + JSON.stringify(base) + ';const old=' + oldPaths + ';const path=location.pathname.slice(root.length).replace(/^\\/+|\\/+$/g,"");location.replace(root+"#/"+(Object.hasOwn(old,path)?old[path]:"404"));'
  await writeFile('dist/404.html','<!doctype html><html lang="en-NZ"><head><meta charset="utf-8"><meta name="robots" content="noindex, follow"><title>Page not found | Kireina Beauty &amp; Spa</title><script>' + script + '</script></head><body><a href="' + escape(fallback) + '">Return to Kireina Beauty &amp; Spa</a></body></html>')
}
await writeFile('dist/sitemap.xml','<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">' + urls.map(url=>'<url><loc>'+escape(url)+'</loc></url>').join('') + '</urlset>')
await writeFile('dist/robots.txt','User-agent: *\nAllow: /\nSitemap: ' + new URL('sitemap.xml',canonical).href + '\n')
