# SEO and localization

Both are opt-in: apply them when the user asks, not by default.

## Contents

- [SEO](#seo)
- [Localization](#localization)

## SEO

Only when the user asks for SEO-oriented content. Don't quietly optimise a
page that was requested as a messaging exercise — it changes the copy in ways
they didn't agree to.

### Start with intent

The useful question isn't "what keywords should we target" but **what is
someone typing, and what do they want when they type it?** Intent falls into a
few kinds, and each wants a different page:

- **Informational** — "what is a vector database". Wants an explanation. A
  product page here converts badly because it answers the wrong question.
- **Comparative** — "X vs Y", "alternatives to X". Wants an honest comparison,
  which means the evidence rules in `messaging.md` apply in full.
- **Transactional** — "X pricing", "X free tier". Wants specifics, fast.
- **Navigational** — "X docs", "X login". Wants to get somewhere; don't put
  marketing in the way.

Match the page to the intent. A page that ranks for a query it doesn't answer
earns a bounce, which is worse than not ranking.

### The mechanics

**Title** (~50–60 characters). What the page is, plus the product. Front-load
the distinctive words; truncation eats the end.

**Meta description** (~150–160 characters). Not a ranking factor, but it's the
copy in the result — write it as an ad for the page. Say what the reader gets.

**One H1**, matching the page's actual subject. It can be the hero headline if
the hero headline is descriptive; if the hero is short and evocative, the H1
may need to carry more.

**Heading hierarchy** that reflects real structure — H2 for sections, H3 for
subsections, no skipped levels. This serves screen readers and search engines
with the same fix.

**Terminology the audience actually searches.** If the industry says
"feature flags" and the product says "release toggles", the page needs the
searched term somewhere prominent, even if the product keeps its own name for
the concept.

**Internal links** with descriptive anchor text — "read the migration guide",
never "click here". Same rule as accessibility, for the same underlying
reason.

### Limits

- **Don't keyword-stuff.** Repetition past natural use reads badly to humans
  and hasn't helped rankings in years.
- **Don't make an unsupported claim because it might rank.** Every rule in
  the main skill about fabricated numbers, certifications and superlatives
  applies unchanged here. Ranking for a claim you can't support is a worse
  outcome than not ranking.
- **Don't degrade the page for search.** If an SEO change makes the copy
  clumsier, the clarity wins. A page that ranks and doesn't convert has cost
  you the work twice.
- **Don't promise rankings.** You can improve how well a page communicates and
  how legible it is to a crawler. Anything beyond that is a claim you can't
  verify.

## Localization

Translation moves words between languages. Localization moves *meaning*
between markets — and marketing copy is exactly where the two diverge most.

### Translate the intent, not the string

A headline that works through wordplay, rhythm or a cultural reference will
not survive a literal translation. What survives is the intent: what the line
is trying to make the reader understand and feel. Rebuild that in the target
language, even when the result isn't a word-for-word match.

Say when you've done this. A stakeholder comparing the two versions should
know that the German hero isn't a mistranslation but a deliberate rebuild, and
why.

### What actually changes

- **Formality.** Many languages force a choice the English didn't have —
  du/Sie, tu/vous, casual/polite registers in Japanese. This is a product
  voice decision, not a translator's detail, and it should be made once and
  applied consistently.
- **Idioms and metaphor.** "Hit the ground running", "out of the box", "move
  the needle" — replace with the local equivalent or say the plain thing.
- **Humour.** Rarely survives. Prefer clarity over a joke that lands in one
  market.
- **Dates, times, numbers, currency.** Format conventions, decimal separators,
  and whether prices should be converted or shown in the original currency
  with local tax handling.
- **Units and addresses.** Metric/imperial, phone and postcode formats, name
  order.
- **Legal and compliance wording.** Claims that are fine in one jurisdiction
  can be regulated in another. Flag this rather than guessing — it's a legal
  question, not a copy one.
- **Reading direction.** For RTL languages the copy work is straightforward;
  the layout consequences are a frontend task worth naming explicitly.
- **Text expansion.** German and Finnish commonly run 30% longer than English;
  CJK is often shorter. A button label that fits in English may not fit
  elsewhere — note where a tight UI constraint exists.

### Terminology in other languages

Some technical terms stay in English in local usage even when the surrounding
copy is translated — developers in most markets say "deployment", "commit",
"pull request". Translating these can make copy *less* clear to the actual
audience. Where you're unsure what the local convention is, flag it as
something a native-speaking practitioner should confirm rather than deciding
by feel.

### Honesty about your own limits

State the confidence level. Fluent output in a language is not the same as
correct market register, and marketing copy is where the gap shows most. For
anything customer-facing at scale, recommend a native review — and say what
specifically needs checking (formality, idiom, technical vocabulary, legal
wording) so the review is quick rather than open-ended.
