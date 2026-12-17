"""Wrap post bodies in the site's blog shell. Usage: build_post.py scripts/posts/<slug>.json ...
Each <name>.json (meta, faq, cta, next) needs a sibling <name>.html holding the article body.
Publish date is today. Writes blog/<slug>/index.html."""
import json, sys, html, re, pathlib
REPO = pathlib.Path.home()/'.superset/projects/invoice'
ref = (REPO/'blog/statement-of-account/index.html').read_text()
head_top = ref[:ref.index('  <title>')]
site_header = ref[ref.index('<body>'):ref.index('  <div class="post-header">')]
footer = ref[ref.index('  <footer class="site-footer">'):]
SITE = 'https://invoice-generator.com.au'
import datetime as _dt
_today = _dt.date.today()
DATE, DATE_H = _today.isoformat(), f'{_today.day} {_today:%B %Y}'
for f in sys.argv[1:]:
    p = json.load(open(f))
    url = f"{SITE}/blog/{p['slug']}/"
    body = open(f.replace('.json', '.html')).read()
    words = len(re.sub(r'<[^>]+>', ' ', body).split())
    mins = max(4, round(words / 220))
    faq_ld = {"@context": "https://schema.org", "@type": "FAQPage", "mainEntity": [
        {"@type": "Question", "name": q, "acceptedAnswer": {"@type": "Answer", "text": a}} for q, a in p['faq']]}
    post_ld = {"@context": "https://schema.org", "@type": "BlogPosting", "headline": p['h1'],
        "description": p['meta'], "datePublished": DATE, "dateModified": DATE,
        "author": {"@type": "Person", "name": "Dyllan Vosloo"},
        "publisher": {"@type": "Organization", "name": "Invoice-Generator.com.au", "url": SITE + "/"},
        "mainEntityOfPage": url}
    e = lambda s: html.escape(s, quote=True)
    faq_html = '\n'.join(f'      <details><summary>{e(q)}</summary><p>{e(a)}</p></details>' for q, a in p['faq'])
    out = f'''{head_top}  <title>{e(p['title'])}</title>
  <meta name="description" content="{e(p['meta'])}">
  <link rel="canonical" href="{url}">
  <link rel="icon" type="image/svg+xml" href="/favicon.svg">
  <link rel="stylesheet" href="/css/style.css?v=8">
  <meta property="og:type" content="article">
  <meta property="og:url" content="{url}">
  <meta property="og:title" content="{e(p['h1'])}">
  <meta property="og:description" content="{e(p['meta'])}">
  <meta property="og:site_name" content="Invoice-Generator.com.au">
  <script type="application/ld+json">
{json.dumps(post_ld, indent=2, ensure_ascii=False)}
  </script>
  <script type="application/ld+json">
{json.dumps(faq_ld, indent=2, ensure_ascii=False)}
  </script>
</head>
{site_header}  <div class="post-header">
    <nav class="breadcrumb" aria-label="Breadcrumb"><a href="/">Home</a> → <a href="/blog/">Blog</a> → {e(p['crumb'])}</nav>
    <span class="pc-tag">{e(p['tag'])}</span>
    <h1>{e(p['h1'])}</h1>
    <div class="post-byline">
      <span class="post-avatar" aria-hidden="true">IG</span>
      <div class="pb-text">
        <span class="pb-author">Dyllan Vosloo, Founder</span>
        <span class="pb-meta">{DATE_H} &middot; {mins} min read</span>
      </div>
    </div>
  </div>

  <article class="content article">
{body.rstrip()}

    <p class="fineprint">This article is general information, not financial, legal or tax advice. For guidance specific to your business, see <a href="https://business.gov.au/" target="_blank" rel="noopener">business.gov.au</a> and the <a href="https://www.ato.gov.au/" target="_blank" rel="noopener">ATO</a>, or speak to your accountant.</p>

    <h2>Frequently asked questions</h2>
    <div class="faq">
{faq_html}
    </div>

    <div class="cta-band">
      <h2>{e(p['cta_h'])}</h2>
      <p>{e(p['cta_p'])}</p>
      <a class="btn btn-primary" href="{p['cta_href']}" style="text-decoration:none; display:inline-flex; width:auto; padding:14px 34px;">{e(p['cta_btn'])}</a>
    </div>
  </article>

  <nav class="post-nav" aria-label="More posts">
    <a href="/blog/">← All posts</a>
    <a href="{p['next'][0]}">Next: {e(p['next'][1])} →</a>
  </nav>

{footer}'''
    d = REPO/'blog'/p['slug']; d.mkdir(exist_ok=True)
    (d/'index.html').write_text(out)
    print(p['slug'], words, 'words', mins, 'min')
