import { ShellCompDirective } from "../directives";
import type {
  StaticCandidate,
  StaticCompletionSpec,
  StaticNodeSpec,
  StaticValueSpec,
} from "../spec";
import {
  collectFlagCandidates,
  fishQuote,
  hasPositionalValues,
  sanitizeComment,
  shortStartCharPattern,
  shortStartPattern,
} from "./utils";

const fishCandidateExpr = (item: StaticCandidate): string =>
  item.description
    ? `${fishQuote(item.value)}$_tab${fishQuote(item.description)}`
    : fishQuote(item.value);

const fishBit = (expr: string, mask: number | string): string =>
  `(math (math --scale 0 ${expr} / ${mask}) % 2)`;

function emitValueBody(spec: StaticValueSpec, indent: string): string[] {
  if (spec.kind === "dynamic") {
    return [`${indent}set _val_kind dynamic`];
  }
  if (spec.kind === "none") {
    return [`${indent}set _val_kind none`];
  }

  return [
    `${indent}set _val_kind static`,
    `${indent}set _val_dir ${spec.directive}`,
    spec.candidates.length > 0
      ? `${indent}set _val_items ${spec.candidates.map(fishCandidateExpr).join(" ")}`
      : `${indent}set _val_items`,
  ];
}

export function renderFishScript(spec: StaticCompletionSpec): string {
  const { name, bin, fn, hasDynamic, nodes } = spec;
  const p = `__${fn}`;
  const commentName = sanitizeComment(name);
  const qName = fishQuote(name);
  const lines: string[] = [];

  lines.push(`# fish completion for ${commentName} -*- shell-script -*-\n`);

  lines.push(
    `function ${p}_transition --no-scope-shadowing\n    set _next_node ""\n    switch "$argv[1]:$argv[2]"`,
  );
  for (const node of nodes) {
    for (const tr of node.transitions) {
      lines.push(
        `        case ${fishQuote(`${node.id}:${tr.token}`)}\n            set _next_node ${tr.targetId}\n            return 0`,
      );
    }
  }
  lines.push("    end\n    return 1\nend\n");

  lines.push(
    `function ${p}_flag_long --no-scope-shadowing\n    switch "$argv[1]:$argv[2]"`,
  );
  for (const node of nodes) {
    for (const flag of node.flags) {
      const patterns = flag.longParseNames
        .map((n) => fishQuote(`${node.id}:${n}`))
        .join(" ");
      lines.push(
        `        case ${patterns}\n            set _fl_name ${fishQuote(flag.name)}\n            set _fl_takes ${flag.takesValue ? 1 : 0}\n            set _fl_inline ${flag.acceptsInlineValue ? 1 : 0}\n            return 0`,
      );
    }
  }
  lines.push("    end\n    return 1\nend\n");

  lines.push(
    `function ${p}_flag_short --no-scope-shadowing\n    switch "$argv[1]:$argv[2]"`,
  );
  for (const node of nodes) {
    for (const flag of node.flags) {
      if (!flag.short) {
        continue;
      }
      lines.push(
        `        case ${fishQuote(`${node.id}:${flag.short}`)}\n            set _fl_name ${fishQuote(flag.name)}\n            set _fl_takes ${flag.takesValue ? 1 : 0}\n            set _fl_inline ${flag.acceptsInlineValue ? 1 : 0}\n            return 0`,
      );
    }
  }
  lines.push("    end\n    return 1\nend\n");

  lines.push(
    `function ${p}_flag_val --no-scope-shadowing\n    set _val_kind none\n    set _val_delim ""\n    set _val_dir ${ShellCompDirective.NoFileComp}\n    set _val_items\n    switch "$argv[1]:$argv[2]"`,
  );
  for (const node of nodes) {
    for (const flag of node.flags) {
      if (flag.value.kind === "none") {
        continue;
      }
      lines.push(`        case ${fishQuote(`${node.id}:${flag.name}`)}`);
      if (flag.delimiter) {
        lines.push(`            set _val_delim ${fishQuote(flag.delimiter)}`);
      }
      lines.push(...emitValueBody(flag.value, "            "));
    }
  }
  lines.push("    end\nend\n");

  lines.push(
    `function ${p}_subcmds --no-scope-shadowing\n    set _sub_items\n    switch "$argv[1]"`,
  );
  for (const node of nodes) {
    if (
      node.visibleSubcommands.length === 0 &&
      node.visibleAliases.length === 0
    ) {
      continue;
    }
    lines.push(`        case ${node.id}`);
    if (node.visibleSubcommands.length > 0) {
      lines.push(
        `            set _sub_items ${node.visibleSubcommands.map(fishCandidateExpr).join(" ")}`,
      );
    }
    if (node.visibleAliases.length > 0) {
      lines.push(
        `            if test "$argv[2]" = 1\n                set -a _sub_items ${node.visibleAliases.map(fishCandidateExpr).join(" ")}\n            end`,
      );
    }
  }
  lines.push("    end\nend\n");

  lines.push(`function ${p}_emit_flags --no-scope-shadowing
    set -l _nid "$argv[1]"
    set -l _cur "$argv[2]"
    set -l _is_dd 0
    set -l _is_short_only 0
    set -l _show_neg 0
    if string match -q -- "--*" "$_cur"
        set _is_dd 1
    else if test (string length -- "$_cur") -gt 1
        set _is_short_only 1
    end
    if string match -q -- "--no*" "$_cur"
        set _show_neg 1
    end
    set -l _raw
    switch "$_nid"`);
  for (const node of nodes) {
    const completable = node.flags.filter((f) => f.completable);
    if (completable.length === 0) {
      continue;
    }
    lines.push(`        case ${node.id}`);
    for (const flag of completable) {
      const tokenId = fishQuote(`f:${flag.name}`);
      const guards = [
        ...(flag.repeatable ? [] : [`not contains -- ${tokenId} $_used`]),
        `not contains -- ${tokenId} $_conf`,
      ];
      const { longItems, lazyNeg, shortItem } = collectFlagCandidates(flag);
      lines.push(
        `            if ${guards.join("; and ")}`,
        "                if test $_is_short_only -eq 0",
        `                    set -a _raw ${longItems.map(fishCandidateExpr).join(" ")}`,
      );
      if (lazyNeg) {
        lines.push(
          `                    if test $_show_neg -eq 1\n                        set -a _raw ${fishCandidateExpr(lazyNeg)}\n                    end`,
        );
      }
      lines.push("                end");
      if (shortItem) {
        lines.push(
          `                if test $_is_dd -eq 0\n                    set -a _raw ${fishCandidateExpr(shortItem)}\n                end`,
        );
      }
      lines.push("            end");
    }
  }
  lines.push("    end\n    set _out_items $_raw\nend\n");

  const nodesWithConflicts = nodes.filter((n) => n.conflictGroups.length > 0);
  if (nodesWithConflicts.length > 0) {
    lines.push(`function ${p}_conflicts --no-scope-shadowing
    set -l _all_used $_used
    if test $_main_cnt -gt 0
        for _k in (seq 0 (math $_main_cnt - 1))
            set -a _all_used "m:$_k"
        end
    end
    if test $_dd_cnt -gt 0
        for _k in (seq 0 (math $_dd_cnt - 1))
            set -a _all_used "d:$_k"
        end
    end
    switch "$argv[1]"`);
    for (const node of nodesWithConflicts) {
      lines.push(`        case ${node.id}`);
      for (const group of node.conflictGroups) {
        lines.push(`            set -l _grp ${group.map(fishQuote).join(" ")}
            set -l _hit 0
            for _m in $_grp
                if contains -- "$_m" $_all_used
                    set _hit 1
                    break
                end
            end
            if test $_hit -eq 1
                for _m in $_grp
                    if not contains -- "$_m" $_all_used
                        set -a _conf "$_m"
                    end
                end
            end`);
      }
    }
    lines.push("    end\nend\n");
  }

  lines.push(
    `function ${p}_pos_val --no-scope-shadowing\n    set _val_kind none\n    set _val_dir ${ShellCompDirective.NoFileComp}\n    set _val_items\n    switch "$argv[1]"`,
  );
  for (const node of nodes) {
    if (!hasPositionalValues(node)) {
      continue;
    }
    lines.push(`        case ${node.id}`);
    function emitSlice(
      slice: StaticNodeSpec["mainArgs"],
      prefix: "m" | "d",
      idxExpr: string,
      indent: string,
    ): string[] {
      if (slice.length === 0) {
        return emitValueBody(node.overflowValue, indent);
      }
      const last = slice.at(-1)!;
      const out: string[] = [`${indent}set -l _aidx ${idxExpr}`];
      if (last.isVariadic) {
        out.push(
          `${indent}if test $_aidx -ge ${slice.length}\n${indent}    set _aidx ${slice.length - 1}\n${indent}end`,
        );
      }
      out.push(
        `${indent}if contains -- "${prefix}:$_aidx" $_conf\n${indent}    return\n${indent}end`,
        `${indent}switch "$_aidx"`,
      );
      for (const [idx, arg] of slice.entries()) {
        out.push(
          `${indent}    case ${idx}`,
          ...emitValueBody(arg.value, `${indent}        `),
        );
      }
      if (!last.isVariadic && node.overflowValue.kind !== "none") {
        out.push(
          `${indent}    case '*'`,
          ...emitValueBody(node.overflowValue, `${indent}        `),
        );
      }
      out.push(`${indent}end`);

      return out;
    }

    lines.push("            if test $_after_dd -eq 1");
    if (node.ddArgs.length > 0) {
      lines.push(
        ...emitSlice(node.ddArgs, "d", "$_dd_cnt", "                "),
      );
    } else if (node.hasDoubleDashToken) {
      lines.push(...emitValueBody(node.overflowValue, "                "));
    } else {
      lines.push(
        ...emitSlice(
          node.mainArgs,
          "m",
          "(math $_main_cnt + $_dd_cnt)",
          "                ",
        ),
      );
    }
    lines.push(
      "            else",
      ...emitSlice(node.mainArgs, "m", "$_main_cnt", "                "),
      "            end",
    );
  }
  lines.push("    end\nend\n");

  const digitNodes = nodes.filter((n) => n.hasDigitShort);
  const stopNodes = nodes.filter((n) => n.stopParsing !== "none");
  const hasDynamicStop = stopNodes.some((n) => n.stopParsing === "dynamic");
  const helpNode = nodes.find((n) => n.isBuiltinHelp);
  const disabledNodes = nodes.filter((n) => n.positionalsDisabled);

  function emitFishRegexHelper(
    fnName: string,
    defaultRe: string,
    nodeRe: (node: StaticNodeSpec) => string,
    negate: boolean,
  ): string {
    const prefix = negate ? "not " : "";
    if (digitNodes.length === 0) {
      return `function ${fnName} --no-scope-shadowing\n    ${prefix}string match -qr -- '${defaultRe}' "$argv[2]"\nend\n`;
    }
    const cases = digitNodes
      .map(
        (node) =>
          `        case ${node.id}\n            set _re ${fishQuote(nodeRe(node))}`,
      )
      .join("\n");

    return `function ${fnName} --no-scope-shadowing\n    set -l _re '${defaultRe}'\n    switch "$argv[1]"\n${cases}\n    end\n    ${prefix}string match -qr -- "$_re" "$argv[2]"\nend\n`;
  }

  lines.push(
    emitFishRegexHelper(
      `${p}_can_consume`,
      "^(--|-[A-Za-z])",
      shortStartPattern,
      true,
    ),
    emitFishRegexHelper(
      `${p}_is_short_start`,
      "^[A-Za-z]",
      shortStartCharPattern,
      false,
    ),
  );

  lines.push(`function ${p}_match_inline --no-scope-shadowing
    set _inline_hit ""
    set _inline_lhs ""
    set _inline_rhs ""
    if not string match -q -- "-*=*" "$argv[2]"
        return 1
    end
    set -l _eq_parts (string split -m 1 -- "=" "$argv[2]")
    set -l _lhs "$_eq_parts[1]"
    set -l _rhs "$_eq_parts[2]"
    if string match -q -- "--*" "$_lhs"
        set -l _fn (string sub -s 3 -- "$_lhs")
        if ${p}_flag_long "$argv[1]" "$_fn"; and test $_fl_inline -eq 1
            set _inline_hit "$_fl_name"
            set _inline_lhs "$_lhs"
            set _inline_rhs "$_rhs"
            return 0
        end
    else if test (string length -- "$_lhs") -ge 2; and ${p}_is_short_start "$argv[1]" (string sub -s 2 -l 1 -- "$_lhs")
        set -l _llen (string length -- "$_lhs")
        for _j in (seq 2 $_llen)
            set -l _ch (string sub -s $_j -l 1 -- "$_lhs")
            if not ${p}_flag_short "$argv[1]" "$_ch"
                break
            end
            if test $_fl_inline -eq 1
                if test $_j -eq $_llen
                    set _inline_hit "$_fl_name"
                    set _inline_lhs "$_lhs"
                    set _inline_rhs "$_rhs"
                    return 0
                end
                break
            end
        end
    end
    return 1
end
`);

  if (hasDynamic) {
    lines.push(`function ${p}_dynamic
    set -l flagPrefix "$argv[1]"
    set -l args (commandline -opc)
    set -l lastArg (commandline -ct)
    set -l results (${fishQuote(bin)} complete -- $args[2..-1] "$lastArg" 2> /dev/null)
    for line in $results[-1..1]
        if test (string trim -- $line) = ""
            set results $results[1..-2]
        else
            break
        end
    end
    set -l comps $results
    set -l directiveLine ":0"
    set -l directive 0
    if test (count $results) -gt 0; and string match -qr -- '^:[0-9]+$' "$results[-1]"
        set directiveLine "$results[-1]"
        set directive (string sub --start 2 -- "$directiveLine")
        set comps $results[1..-2]
    end
    set -l _file_mask ${fishBit("$directive", ShellCompDirective.FilterFileExt)}
    set -l _dir_mask ${fishBit("$directive", ShellCompDirective.FilterDirs)}
    set -l _out_prefix "$flagPrefix"
    if test $_file_mask -eq 1; or test $_dir_mask -eq 1
        set _out_prefix ""
    end
    set -l _lines
    for comp in $comps
        set -a _lines "$_out_prefix$comp"
    end
    set -a _lines "$directiveLine"
    set --global ${p}_perform_completion_once_result $_lines
end
`);
  }

  const dynFallback = (prefixExpr: string): string =>
    hasDynamic
      ? `        ${p}_dynamic ${prefixExpr}`
      : `        set --global ${p}_perform_completion_once_result ":${ShellCompDirective.NoFileComp}"`;

  const stopCase =
    stopNodes.length > 0
      ? `\n    switch $_node\n${stopNodes.map((node) => `        case ${node.id}\n            set _stop ${node.stopParsing}`).join("\n")}\n    end`
      : "";

  const dynamicStopGuard = hasDynamicStop
    ? `\n    if test "$_stop" = dynamic; and test (count $_rem) -gt 0
        set -l _dyn_prefix ""
        if not contains -- "--" $_rem; and ${p}_match_inline $_node "$lastArg"
            set _dyn_prefix "$_inline_lhs="
            set --global ${p}_inline_prefix "$_dyn_prefix"
        end
        ${p}_dynamic "$_dyn_prefix"
        return
    end`
    : "";

  const conflictCall =
    nodesWithConflicts.length > 0 ? `\n    ${p}_conflicts $_node` : "";

  const helpBlock = helpNode
    ? `\n    if test $_node -eq ${helpNode.id}
        set -l _hnode 0
        for _w in $_words $_dd_words
            if not ${p}_transition $_hnode "$_w"
                set --global ${p}_perform_completion_once_result ":${ShellCompDirective.NoFileComp}"
                return
            end
            set _hnode $_next_node
        end
        set -l _sub_items
        ${p}_subcmds $_hnode 0
        set -l _emit_list $_sub_items
        ${p}_emit_filtered "" "$lastArg" ${ShellCompDirective.NoFileComp} 0
        return
    end`
    : "";

  const disabledBlock =
    disabledNodes.length > 0
      ? `\n    switch $_node
        case ${disabledNodes.map((n) => n.id).join(" ")}
            set -l _emit_list $_sub_items
            ${p}_emit_filtered "" "$lastArg" ${ShellCompDirective.NoFileComp} 0
            return
    end`
      : "";

  lines.push(`function ${p}_emit_filtered --no-scope-shadowing
    set -l _prefix "$argv[1]"
    set -l _cur "$argv[2]"
    set -l _dir "$argv[3]"
    set -l _skip_filter "$argv[4]"
    set -l _plen (string length -- "$_cur")
    set -l _seen
    set -l _lines
    for _item in $_emit_list
        set -l _val (string split -m 1 -- $_tab "$_item")[1]
        if test "$_skip_filter" -eq 0
            if test $_plen -gt 0; and test (string sub -l $_plen -- "$_val") != "$_cur"
                continue
            end
            if contains -- "$_val" $_seen
                continue
            end
            set -a _seen "$_val"
        end
        set -a _lines "$_prefix$_item"
    end
    set -a _lines ":$_dir"
    set --global ${p}_perform_completion_once_result $_lines
end

function ${p}_emit_flag_val --no-scope-shadowing
    set -l _fprefix "$argv[1]"
    set -l _vcur "$argv[2]"
    if test "$_val_kind" = dynamic
${dynFallback('"$_fprefix"')}
        return
    end
    if test "$_val_kind" = none
        set --global ${p}_perform_completion_once_result ":${ShellCompDirective.NoFileComp}"
        return
    end
    set -l _file_mask ${fishBit("$_val_dir", ShellCompDirective.FilterFileExt)}
    set -l _dir_mask ${fishBit("$_val_dir", ShellCompDirective.FilterDirs)}
    if test $_file_mask -eq 1; or test $_dir_mask -eq 1
        set -l _emit_list $_val_items
        ${p}_emit_filtered "" "$_vcur" "$_val_dir" 1
        return
    end
    if test -n "$_val_delim"; and string match -q -- "*$_val_delim*" "$_vcur"
        set -l _parts (string split -r -m 1 -- "$_val_delim" "$_vcur")
        set -l _head "$_parts[1]$_val_delim"
        set -l _icur "$_parts[2]"
        set -l _picked (string split -- "$_val_delim" "$_parts[1]")
        set -l _emit_list
        for _item in $_val_items
            set -l _v (string split -m 1 -- $_tab "$_item")[1]
            if not contains -- "$_v" $_picked
                set -a _emit_list "$_item"
            end
        end
        ${p}_emit_filtered "$_fprefix$_head" "$_icur" "$_val_dir" 0
    else
        set -l _emit_list $_val_items
        ${p}_emit_filtered "$_fprefix" "$_vcur" "$_val_dir" 0
    end
end

function ${p}_perform_completion
    set --global ${p}_inline_prefix ""
    set -l _tab (printf '\\t')
    set -l args (commandline -opc)
    set -l lastArg (commandline -ct)
    set -l prior $args[2..-1]
    set -l _node 0
    set -l _matched_idx
    set -l _next_node ""
    set -l _fl_name ""
    set -l _fl_takes 0
    set -l _fl_inline 0
    set -l _plen (count $prior)
    set -l _i 1
    while test $_i -le $_plen
        set -l _tok "$prior[$_i]"
        set -l _tlen (string length -- "$_tok")
        if test "$_tok" = "--"
            break
        else if test $_tlen -gt 2; and string match -q -- "--*" "$_tok"
            set -l _rest (string sub -s 3 -- "$_tok")
            set -l _has_eq 0
            set -l _fname "$_rest"
            if string match -q -- "*=*" "$_rest"
                set _has_eq 1
                set _fname (string split -m 1 -- "=" "$_rest")[1]
            end
            if not ${p}_flag_long $_node "$_fname"
                break
            end
            set _i (math $_i + 1)
            if test $_has_eq -eq 0; and test $_fl_takes -eq 1; and test $_i -le $_plen; and ${p}_can_consume $_node "$prior[$_i]"
                set _i (math $_i + 1)
            end
            continue
        else if test $_tlen -ge 2; and string match -q -- "-*" "$_tok"; and ${p}_is_short_start $_node (string sub -s 2 -l 1 -- "$_tok")
            set -l _takes_next 0
            set -l _bad_short 0
            for _j in (seq 2 $_tlen)
                set -l _ch (string sub -s $_j -l 1 -- "$_tok")
                if not ${p}_flag_short $_node "$_ch"
                    set _bad_short 1
                    break
                end
                if test $_fl_inline -eq 1
                    if test $_j -eq $_tlen; and test $_fl_takes -eq 1
                        set _takes_next 1
                    end
                    break
                end
            end
            if test $_bad_short -eq 1
                break
            end
            set _i (math $_i + 1)
            if test $_takes_next -eq 1; and test $_i -le $_plen; and ${p}_can_consume $_node "$prior[$_i]"
                set _i (math $_i + 1)
            end
            continue
        end
        if ${p}_transition $_node "$_tok"
            set _node $_next_node
            set -a _matched_idx $_i
            set _i (math $_i + 1)
            continue
        end
        break
    end
    set -l _rem
    if test (count $_matched_idx) -eq 0
        set _rem $prior
    else
        for _idx in (seq 1 $_plen)
            if not contains -- $_idx $_matched_idx
                set -a _rem "$prior[$_idx]"
            end
        end
    end
    set -l _stop none${stopCase}${dynamicStopGuard}
    set -l _used
    set -l _words
    set -l _dd_words
    set -l _after_dd 0
    set -l _stopped 0
    set -l _pending ""
    set -l _rlen (count $_rem)
    set _i 1
    while test $_i -le $_rlen
        set -l _tok "$_rem[$_i]"
        set -l _tlen (string length -- "$_tok")
        if test "$_tok" = "--"
            set _after_dd 1
            if test $_i -lt $_rlen
                set _dd_words $_rem[(math $_i + 1)..-1]
            end
            break
        else if test $_tlen -gt 2; and string match -q -- "--*" "$_tok"
            set -l _rest (string sub -s 3 -- "$_tok")
            set -l _has_eq 0
            set -l _fname "$_rest"
            if string match -q -- "*=*" "$_rest"
                set _has_eq 1
                set _fname (string split -m 1 -- "=" "$_rest")[1]
            end
            if not ${p}_flag_long $_node "$_fname"
                if test "$_stop" = "unknown-flag"
                    set _stopped 1
                    set -a _words $_rem[$_i..-1]
                    break
                end
                set _i (math $_i + 1)
                continue
            end
            if test $_fl_inline -eq 1
                if test $_has_eq -eq 1; or test $_fl_takes -eq 0
                    set -a _used "f:$_fl_name"
                else if test (math $_i + 1) -le $_rlen; and ${p}_can_consume $_node "$_rem[(math $_i + 1)]"
                    set -a _used "f:$_fl_name"
                    set _i (math $_i + 1)
                else if test $_i -eq $_rlen
                    set _pending "$_fl_name"
                end
            else
                set -a _used "f:$_fl_name"
            end
            set _i (math $_i + 1)
            continue
        else if test $_tlen -ge 2; and string match -q -- "-*" "$_tok"; and ${p}_is_short_start $_node (string sub -s 2 -l 1 -- "$_tok")
            if test "$_stop" = "unknown-flag"
                set -l _all_known 1
                for _j in (seq 2 $_tlen)
                    set -l _ch (string sub -s $_j -l 1 -- "$_tok")
                    if not ${p}_flag_short $_node "$_ch"
                        set _all_known 0
                        break
                    end
                    if test $_fl_inline -eq 1
                        break
                    end
                end
                if test $_all_known -eq 0
                    set _stopped 1
                    set -a _words $_rem[$_i..-1]
                    break
                end
            end
            for _j in (seq 2 $_tlen)
                set -l _ch (string sub -s $_j -l 1 -- "$_tok")
                if not ${p}_flag_short $_node "$_ch"
                    continue
                end
                if test $_fl_inline -eq 0
                    set -a _used "f:$_fl_name"
                else
                    if test $_j -lt $_tlen; or test $_fl_takes -eq 0
                        set -a _used "f:$_fl_name"
                    else if test (math $_i + 1) -le $_rlen; and ${p}_can_consume $_node "$_rem[(math $_i + 1)]"
                        set -a _used "f:$_fl_name"
                        set _i (math $_i + 1)
                    else if test $_i -eq $_rlen
                        set _pending "$_fl_name"
                    end
                    break
                end
            end
            set _i (math $_i + 1)
            continue
        end
        if test "$_stop" = "first-positional"
            set _stopped 1
            set -a _words $_rem[$_i..-1]
            break
        end
        set -a _words "$_tok"
        set _i (math $_i + 1)
    end
    set -l _val_kind none
    set -l _val_delim ""
    set -l _val_dir ${ShellCompDirective.NoFileComp}
    set -l _val_items
    if test -n "$_pending"
        ${p}_flag_val $_node "$_pending"
        ${p}_emit_flag_val "" "$lastArg"
        return
    end
    set -l _main_cnt (count $_words)
    set -l _dd_cnt (count $_dd_words)
    set -l _conf${conflictCall}
    if test $_after_dd -eq 0; and test $_stopped -eq 0
        if ${p}_match_inline $_node "$lastArg"
            set --global ${p}_inline_prefix "$_inline_lhs="
            ${p}_flag_val $_node "$_inline_hit"
            ${p}_emit_flag_val "$_inline_lhs=" "$_inline_rhs"
            return
        end
        if string match -q -- "-*" "$lastArg"
            set -l _out_items
            ${p}_emit_flags $_node "$lastArg"
            set -l _emit_list $_out_items
            ${p}_emit_filtered "" "$lastArg" ${ShellCompDirective.NoFileComp} 0
            return
        end
    end${helpBlock}
    set -l _sub_items
    if test $_after_dd -eq 0; and test $_main_cnt -eq 0
        set -l _inc_alias 0
        if test -n "$lastArg"
            set _inc_alias 1
        end
        ${p}_subcmds $_node $_inc_alias
    end${disabledBlock}
    ${p}_pos_val $_node
    if test "$_val_kind" = dynamic
${dynFallback('""')}
        return
    end
    if test "$_val_kind" = none
        set -l _emit_list $_sub_items
        ${p}_emit_filtered "" "$lastArg" ${ShellCompDirective.NoFileComp} 0
        return
    end
    set -l _file_mask ${fishBit("$_val_dir", ShellCompDirective.FilterFileExt)}
    set -l _dir_mask ${fishBit("$_val_dir", ShellCompDirective.FilterDirs)}
    if test $_file_mask -eq 1; or test $_dir_mask -eq 1
        set -l _emit_list $_val_items
        ${p}_emit_filtered "" "$lastArg" "$_val_dir" 1
        return
    end
    set -l _emit_list $_sub_items $_val_items
    ${p}_emit_filtered "" "$lastArg" "$_val_dir" 0
end

function ${p}_perform_completion_once
    if test -n "$${p}_perform_completion_once_result"
        return 0
    end
    ${p}_perform_completion
    if test -z "$${p}_perform_completion_once_result"
        return 1
    end
    return 0
end

function ${p}_clear_perform_completion_once_result
    set --erase ${p}_perform_completion_once_result
    set --erase ${p}_inline_prefix
end

function ${p}_requires_order_preservation
    ${p}_perform_completion_once
    if test -z "$${p}_perform_completion_once_result"
        return 1
    end
    set -l directive (string sub --start 2 $${p}_perform_completion_once_result[-1])
    set -l shellCompDirectiveKeepOrder ${ShellCompDirective.KeepOrder}
    set -l keeporder ${fishBit("$directive", "$shellCompDirectiveKeepOrder")}
    if test $keeporder -ne 0
        return 0
    end
    return 1
end

function ${p}_prepare_completions
    set --erase ${p}_comp_results
    ${p}_perform_completion_once
    if test -z "$${p}_perform_completion_once_result"
        return 1
    end

    set -l directive (string sub --start 2 $${p}_perform_completion_once_result[-1])
    set --global ${p}_comp_results $${p}_perform_completion_once_result[1..-2]

    set -l shellCompDirectiveError ${ShellCompDirective.Error}
    set -l shellCompDirectiveNoSpace ${ShellCompDirective.NoSpace}
    set -l shellCompDirectiveNoFileComp ${ShellCompDirective.NoFileComp}
    set -l shellCompDirectiveFilterFileExt ${ShellCompDirective.FilterFileExt}
    set -l shellCompDirectiveFilterDirs ${ShellCompDirective.FilterDirs}

    if test -z "$directive"
        set directive 0
    end

    set -l compErr ${fishBit("$directive", "$shellCompDirectiveError")}
    if test $compErr -eq 1
        return 1
    end

    set -l filefilter ${fishBit("$directive", "$shellCompDirectiveFilterFileExt")}
    set -l dirfilter ${fishBit("$directive", "$shellCompDirectiveFilterDirs")}
    if test $filefilter -eq 1; or test $dirfilter -eq 1
        set -l lastArg (commandline -ct)
        set -l flagPrefix "$${p}_inline_prefix"
        set -l matchCur "$lastArg"
        if test -n "$flagPrefix"
            set matchCur (string sub -s (math (string length -- "$flagPrefix") + 1) -- "$lastArg")
        end
        set -l dirPrefix ""
        set -l basePrefix "$matchCur"
        if string match -q -- "*/*" "$matchCur"
            set -l pathParts (string split -r -m 1 -- "/" "$matchCur")
            set dirPrefix "$pathParts[1]/"
            set basePrefix "$pathParts[2]"
        end
        set -l searchDir "."
        if test -n "$dirPrefix"
            set searchDir "$dirPrefix"
        end
        set -l extList
        for rawItem in $${p}_comp_results
            set -l ext (string trim -l -c '.' -- "$rawItem")
            if test -n "$ext"
                set -a extList "$ext"
            end
        end
        set -l matched
        if test -d "$searchDir"
            for entry in "$searchDir"/*
                if not test -e "$entry"
                    continue
                end
                set -l base (path basename -- "$entry")
                if test -n "$basePrefix"; and not string match -q -- "$basePrefix*" "$base"
                    continue
                end
                if test -d "$entry"
                    set -a matched "$flagPrefix$dirPrefix$base/"
                else if test $dirfilter -eq 0
                    if test (count $extList) -eq 0
                        set -a matched "$flagPrefix$dirPrefix$base"
                    else
                        for ext in $extList
                            if string match -q -- "*.$ext" "$base"
                                set -a matched "$flagPrefix$dirPrefix$base"
                                break
                            end
                        end
                    end
                end
            end
        end
        set --global ${p}_comp_results $matched
        return 0
    end

    set -l nospace ${fishBit("$directive", "$shellCompDirectiveNoSpace")}
    set -l nofiles ${fishBit("$directive", "$shellCompDirectiveNoFileComp")}

    set -l numComps (count $${p}_comp_results)
    if test $numComps -eq 0
        if test $nofiles -eq 1
            return 0
        else
            return 1
        end
    end

    if test $nospace -ne 0; and test $numComps -eq 1
        set -l _tab (printf '\\t')
        set -l split (string split --max 1 -- "$_tab" $${p}_comp_results[1])
        set -l lastChar (string sub -s -1 -- "$split[1]")
        if test -n "$split[1]"; and not contains -- "$lastChar" "/" "=" ":" "@" ","
            set --global ${p}_comp_results "$split[1]" "$split[1]."
        end
    end

    return 0
end

complete -c ${qName} -e
complete -c ${qName} -n '${p}_clear_perform_completion_once_result'
complete -c ${qName} -n 'not ${p}_requires_order_preservation && ${p}_prepare_completions' -f -a '$${p}_comp_results'
complete -c ${qName} -k -n '${p}_requires_order_preservation && ${p}_prepare_completions' -f -a '$${p}_comp_results'`);

  return lines.join("\n");
}
