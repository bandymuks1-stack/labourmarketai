/**
 * "not only done but also reviewed" affirms what it names. Placed right after
 * a negator in a pattern, this keeps such a phrase from being read as denied.
 * One list for every reader of a denial.
 */
export const NOT_ONLY_SOURCE =
  "(?!\\s+(?:only|just|merely|simply|tik|vien|только|просто|лишь|nur|blo(?:ß|ss)|alleen|slechts|enkel|tylko|jedynie|bara|endast|enbart|kun|bare|blot)(?!\\p{L}))";

/** A word a denial may reach over; "but" and "and" end it: "not safe but blocked" is
 *  blocked. Dutch "en" is left out: in Danish and Swedish it is the article. */
export const DENIED_REACH_WORD_SOURCE =
  "(?!(?:but|and|bet|ir|tačiau|tik|но|и|а|зато|aber|und|sondern|maar|ale|lecz|men|och|utan|og|only)(?!\\p{L}))\\p{L}+";
