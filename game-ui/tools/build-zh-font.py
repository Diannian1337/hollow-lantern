# Builds self-hosted subsets of Noto Serif SC (SIL Open Font License) for the Chinese UI. Run it again
# after changing the zh tables: python tools/build-zh-font.py (needs internet: it uses the Google Fonts API).
#  weight 600: every character in the zh tables + all of GB2312 (6763 characters), for dialogue (AI lines can use any of them)
#  weight 800: the characters in the zh tables only, for headings
import re, urllib.parse, urllib.request, os, sys
root = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'public') + os.sep
out_dir = os.path.join(root, 'assets', 'fonts') + os.sep
UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Safari/537.36'
src = open(os.path.join(root, 'js', 'lang', 'zh.js'), encoding='utf-8').read() + open(os.path.join(root, 'js', 'lang', 'zh-engine.js'), encoding='utf-8').read()
punct = '，。、：；？！「」『』（）《》…—·“”‘’～'
cjk = lambda c: '\u3000' <= c <= '\u9fff' or '\uff00' <= c <= '\uffef'
ui = sorted({c for c in src if cjk(c)} | set(punct))
common = []
for hi in range(0xB0, 0xF8):
    for lo in range(0xA1, 0xFF):
        try:
            common.append(bytes([hi, lo]).decode('gb2312'))
        except UnicodeDecodeError:
            pass
body = sorted(set(ui) | set(common))
print('ui chars', len(ui), 'body chars', len(body))

def fetch(chars, weight, name):
    q = urllib.parse.quote(''.join(chars))
    url = f'https://fonts.googleapis.com/css2?family=Noto+Serif+SC:wght@{weight}&text={q}&display=swap'
    css = urllib.request.urlopen(urllib.request.Request(url, headers={'User-Agent': UA})).read().decode()
    m = re.search(r'url\((https://[^)]+)\)', css)
    data = urllib.request.urlopen(urllib.request.Request(m.group(1), headers={'User-Agent': UA})).read()
    open(out_dir + name, 'wb').write(data)
    return len(data)

def ranges(chars):
    cps = sorted(ord(c) for c in chars)
    out = []
    start = prev = cps[0]
    for c in cps[1:]:
        if c == prev + 1:
            prev = c
            continue
        out.append((start, prev)); start = prev = c
    out.append((start, prev))
    return ', '.join(f'U+{a:X}' if a == b else f'U+{a:X}-{b:X}' for a, b in out)

faces = []
CH = 500
chunks = [body[i:i + CH] for i in range(0, len(body), CH)]
for i, ch in enumerate(chunks):
    name = f'NotoSerifSC-600-{i}.woff2'
    n = fetch(ch, 600, name)
    print(name, n)
    faces.append((600, name, ranges(ch)))
uchunks = [ui[i:i + CH] for i in range(0, len(ui), CH)]
for i, ch in enumerate(uchunks):
    name = f'NotoSerifSC-800-{i}.woff2'
    n = fetch(ch, 800, name)
    print(name, n)
    faces.append((800, name, ranges(ch)))

css = ['/* Chinese text: subsets of Noto Serif SC (SIL Open Font License), built by tools/build-zh-font.py.',
       '   Weight 600 holds all of GB2312 (6763 characters) plus every character in the zh tables; weight 800 only the',
       '   zh tables (headings). Anything else falls back to the system\'s serif CJK font. */']
for w, name, rg in faces:
    css.append(f"@font-face {{ font-family: 'Hollow SC'; src: url('../assets/fonts/{name}') format('woff2'); font-weight: {w}; font-display: swap;\n  unicode-range: {rg}; }}")
open(os.path.join(root, 'css', 'fonts-zh.css'), 'w', encoding='utf-8').write('\n'.join(css) + '\n')
print('css ok')
