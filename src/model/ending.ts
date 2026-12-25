/**
 * How a completion ended, from its finish reason. HTTP 200 alone does not say that an answer is whole.
 * normal: whole. cut_off: at the output limit. withheld: the provider's filter kept it back. abnormal: anything else, also when no reason is given.
 */
export type Ending = "normal" | "cut_off" | "withheld" | "abnormal";

export function endingOf(reason: string | null): Ending {
  const said = (reason ?? "").toLowerCase();
  if (/^(stop|tool_calls|function_call)$/.test(said)) return "normal";
  if (/^(length|max_tokens|max_output_tokens)$/.test(said)) return "cut_off";
  if (/^(content_filter|safety|recitation|blocklist|prohibited_content|spii|refusal)$/.test(said)) return "withheld";
  return "abnormal";
}
/** Why nothing of an answer is used that did not end normally. */
export const notWhole = (ending: Ending, reason: string | null): string => (ending === "cut_off" ? "the answer was cut off at the output limit" : ending === "withheld" ? "the provider withheld a part of the answer" : `the answer ended abnormally (${(reason ?? "no reason given").slice(0, 40)})`);
