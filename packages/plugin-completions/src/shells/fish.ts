import { collectFlagCandidates } from "../candidates";
import { ShellCompDirective } from "../directives";
import type {
  StaticCandidate,
  StaticCompletionSpec,
  StaticFlagSpec,
  StaticNodeSpec,
  StaticValueSpec,
} from "../spec";
import type {
  PositionalBranchPlan,
  PositionalIndexSource,
  SpecSummary,
} from "./utils";
import {
  DEFAULT_SHORT_CHAR_RE,
  DEFAULT_SHORT_START_RE,
  fishQuote,
  hasPositionalValues,
  planNodePositionals,
  sanitizeComment,
  shortStartCharPattern,
  shortStartPattern,
  summarizeSpec,
} from "./utils";

const POS_INDEX_EXPR: Record<PositionalIndexSource, string> = {
  main: "$_main_cnt",
  dd: "$_dd_cnt",
  combined: "(math $_main_cnt + $_dd_cnt)",
};

const fishCandidateExpr = (item: StaticCandidate): string =>
  item.description
    ? `${fishQuote(item.value)}$_tab${fishQuote(item.description)}`
    : fishQuote(item.value);

const flagAssign = (flag: StaticFlagSpec): string =>
  `set _fl_name ${fishQuote(flag.name)}; set _fl_takes ${flag.takesValue ? 1 : 0}; set _fl_inline ${flag.acceptsInlineValue ? 1 : 0}; return 0`;

const fishSwitch = (expr: string, cases: readonly string[]): string =>
  cases.length > 0
    ? `    switch ${expr}\n${cases.join("\n")}\n    end`
    : `    switch ${expr}\n    end`;

function emitValueBody(spec: StaticValueSpec, indent: string): string[] {
  if (spec.kind !== "static") {
    return [`${indent}set _val_kind ${spec.kind}`];
  }

  return [
    `${indent}set _val_kind static; set _val_dir ${spec.directive}`,
    spec.candidates.length > 0
      ? `${indent}set _val_items ${spec.candidates.map(fishCandidateExpr).join(" ")}`
      : `${indent}set _val_items`,
  ];
}

const emitTransitions = (p: string, nodes: readonly StaticNodeSpec[]) =>
  `function ${p}_transition --no-scope-shadowing\n    set _next_node ""\n${fishSwitch(
    '"$argv[1]:$argv[2]"',
    nodes.flatMap((n) =>
      n.transitions.map(
        (tr) =>
          `        case ${fishQuote(`${n.id}:${tr.token}`)}\n            set _next_node ${tr.targetId}; return 0`,
      ),
    ),
  )}\n    return 1\nend`;

const emitFlagTable = (
  name: string,
  nodes: readonly StaticNodeSpec[],
  patterns: (node: StaticNodeSpec, flag: StaticFlagSpec) => string | undefined,
) =>
  `function ${name} --no-scope-shadowing\n${fishSwitch(
    '"$argv[1]:$argv[2]"',
    nodes.flatMap((n) =>
      n.flags.flatMap((f) => {
        const pat = patterns(n, f);

        return pat ? [`        case ${pat}\n            ${flagAssign(f)}`] : [];
      }),
    ),
  )}\n    return 1\nend`;

const emitFlagValues = (p: string, nodes: readonly StaticNodeSpec[]) =>
  `function ${p}_flag_val --no-scope-shadowing\n    set _val_kind none; set _val_delim ""; set _val_dir ${ShellCompDirective.NoFileComp}; set _val_items\n${fishSwitch(
    '"$argv[1]:$argv[2]"',
    nodes.flatMap((n) =>
      n.flags
        .filter((f) => f.value.kind !== "none")
        .map((f) =>
          [
            `        case ${fishQuote(`${n.id}:${f.name}`)}`,
            ...(f.delimiter
              ? [`            set _val_delim ${fishQuote(f.delimiter)}`]
              : []),
            ...emitValueBody(f.value, "            "),
          ].join("\n"),
        ),
    ),
  )}\nend`;

const emitSubcommands = (p: string, nodes: readonly StaticNodeSpec[]) =>
  `function ${p}_subcmds --no-scope-shadowing\n    set _sub_items\n${fishSwitch(
    '"$argv[1]"',
    nodes
      .filter((n) => n.visibleSubcommands.length + n.visibleAliases.length > 0)
      .map((n) =>
        [
          `        case ${n.id}`,
          ...(n.visibleSubcommands.length > 0
            ? [
                `            set _sub_items ${n.visibleSubcommands.map(fishCandidateExpr).join(" ")}`,
              ]
            : []),
          ...(n.visibleAliases.length > 0
            ? [
                `            test "$argv[2]" = 1; and set -a _sub_items ${n.visibleAliases.map(fishCandidateExpr).join(" ")}`,
              ]
            : []),
        ].join("\n"),
      ),
  )}\nend`;

function emitCompletableFlags(
  p: string,
  nodes: readonly StaticNodeSpec[],
): string {
  const cases = nodes.flatMap((node) => {
    const completable = node.flags.filter((f) => f.completable);
    if (completable.length === 0) {
      return [];
    }
    const body = completable.map((flag) => {
      const tokenId = fishQuote(flag.name);
      const guards = [
        ...(flag.repeatable ? [] : [`not contains -- ${tokenId} $_used`]),
        `not contains -- ${tokenId} $_conf`,
      ];
      const { longItems, lazyNeg, shortItem } = collectFlagCandidates(flag);

      return [
        `            if ${guards.join("; and ")}`,
        "                if test $_is_short_only -eq 0",
        `                    set -a _raw ${longItems.map(fishCandidateExpr).join(" ")}`,
        ...(lazyNeg
          ? [
              `                    test $_show_neg -eq 1; and set -a _raw ${fishCandidateExpr(lazyNeg)}`,
            ]
          : []),
        "                end",
        ...(shortItem
          ? [
              `                test $_is_dd -eq 0; and set -a _raw ${fishCandidateExpr(shortItem)}`,
            ]
          : []),
        "            end",
      ].join("\n");
    });

    return [`        case ${node.id}\n${body.join("\n")}`];
  });

  return `function ${p}_emit_flags --no-scope-shadowing
    set -l _nid "$argv[1]"; set -l _cur "$argv[2]"
    set -l _is_dd 0; set -l _is_short_only 0; set -l _show_neg 0
    if string match -q -- "--*" "$_cur"
        set _is_dd 1
    else if test (string length -- "$_cur") -gt 1
        set _is_short_only 1
    end
    string match -q -- "--no*" "$_cur"; and set _show_neg 1
    set -l _raw
${fishSwitch('"$_nid"', cases)}
    set _out_items $_raw
end`;
}

function emitConflicts(
  p: string,
  nodesWithConflicts: readonly StaticNodeSpec[],
): string {
  if (nodesWithConflicts.length === 0) {
    return "";
  }
  const cases = nodesWithConflicts.map((node) => {
    const calls = node.conflictGroups.map(
      (g) => `            ${p}_mark_conflict ${g.map(fishQuote).join(" ")}`,
    );

    return `        case ${node.id}\n${calls.join("\n")}`;
  });

  return `function ${p}_mark_conflict --no-scope-shadowing
    for _m in $argv
        if contains -- "$_m" $_used
            for _o in $argv
                not contains -- "$_o" $_used; and set -a _conf "$_o"
            end
            return
        end
    end
end

function ${p}_conflicts --no-scope-shadowing
${fishSwitch('"$argv[1]"', cases)}
end`;
}

function emitPositionalBranch(
  plan: PositionalBranchPlan,
  indent: string,
): string[] {
  if (plan.kind === "value") {
    return emitValueBody(plan.spec, indent);
  }
  const out = [`${indent}set -l _aidx ${POS_INDEX_EXPR[plan.index]}`];
  if (plan.variadic) {
    out.push(
      `${indent}test $_aidx -ge ${plan.args.length}; and set _aidx ${plan.args.length - 1}`,
    );
  }
  out.push(
    `${indent}switch "$_aidx"`,
    ...plan.args.flatMap((arg, idx) => [
      `${indent}    case ${idx}`,
      ...emitValueBody(arg.value, `${indent}        `),
    ]),
    ...(!plan.variadic && plan.overflow.kind !== "none"
      ? [
          `${indent}    case '*'`,
          ...emitValueBody(plan.overflow, `${indent}        `),
        ]
      : []),
    `${indent}end`,
  );

  return out;
}

const emitPositionalValues = (p: string, nodes: readonly StaticNodeSpec[]) =>
  `function ${p}_pos_val --no-scope-shadowing\n    set _val_kind none; set _val_dir ${ShellCompDirective.NoFileComp}; set _val_items\n${fishSwitch(
    '"$argv[1]"',
    nodes.filter(hasPositionalValues).map((node) => {
      const plan = planNodePositionals(node);

      return [
        `        case ${node.id}`,
        "            if test $_after_dd -eq 1",
        ...emitPositionalBranch(plan.afterDd, "                "),
        "            else",
        ...emitPositionalBranch(plan.beforeDd, "                "),
        "            end",
      ].join("\n");
    }),
  )}\nend`;

function emitRegexHelper(
  fnName: string,
  defaultRe: string,
  digitNodes: readonly StaticNodeSpec[],
  nodeRe: (node: StaticNodeSpec) => string,
  negate: boolean,
): string {
  const prefix = negate ? "not " : "";
  if (digitNodes.length === 0) {
    return `function ${fnName} --no-scope-shadowing\n    ${prefix}string match -qr -- '${defaultRe}' "$argv[2]"\nend`;
  }
  const cases = digitNodes.map(
    (node) =>
      `        case ${node.id}\n            set _re ${fishQuote(nodeRe(node))}`,
  );

  return `function ${fnName} --no-scope-shadowing\n    set -l _re '${defaultRe}'\n${fishSwitch('"$argv[1]"', cases)}\n    ${prefix}string match -qr -- "$_re" "$argv[2]"\nend`;
}

const emitBitAndInlineHelpers = (p: string) => `function ${p}_has_bit
    test (math (math --scale 0 $argv[1] / $argv[2]) % 2) -ne 0
end

function ${p}_match_inline --no-scope-shadowing
    set _inline_hit ""; set _inline_lhs ""; set _inline_rhs ""
    string match -q -- "-*=*" "$argv[2]"; or return 1
    set -l _eq_parts (string split -m 1 -- "=" "$argv[2]")
    set -l _lhs "$_eq_parts[1]"; set -l _rhs "$_eq_parts[2]"
    if string match -q -- "--*" "$_lhs"
        set -l _fn (string sub -s 3 -- "$_lhs")
        if ${p}_flag_long "$argv[1]" "$_fn"; and test $_fl_inline -eq 1
            set _inline_hit "$_fl_name"; set _inline_lhs "$_lhs"; set _inline_rhs "$_rhs"; return 0
        end
    else if test (string length -- "$_lhs") -ge 2; and ${p}_is_short_start "$argv[1]" (string sub -s 2 -l 1 -- "$_lhs")
        set -l _llen (string length -- "$_lhs")
        for _j in (seq 2 $_llen)
            ${p}_flag_short "$argv[1]" (string sub -s $_j -l 1 -- "$_lhs"); or break
            if test $_fl_inline -eq 1
                if test $_j -eq $_llen
                    set _inline_hit "$_fl_name"; set _inline_lhs "$_lhs"; set _inline_rhs "$_rhs"; return 0
                end
                break
            end
        end
    end
    return 1
end`;

const emitDynamicHelper = (p: string, bin: string) => `function ${p}_dynamic
    set -l flagPrefix "$argv[1]"
    set -l args (commandline -opc)
    set -l lastArg (commandline -ct)
    set -l results (${fishQuote(bin)} complete -- $args[2..-1] "$lastArg" 2> /dev/null)
    for line in $results[-1..1]
        if test (string trim -- $line) = ""; set results $results[1..-2]; else; break; end
    end
    set -l comps $results; set -l directiveLine ":0"; set -l directive 0
    if test (count $results) -gt 0; and string match -qr -- '^:[0-9]+$' "$results[-1]"
        set directiveLine "$results[-1]"
        set directive (string sub --start 2 -- "$directiveLine")
        set comps $results[1..-2]
    end
    set -l _out_prefix "$flagPrefix"
    if ${p}_has_bit $directive ${ShellCompDirective.FilterFileExt}; or ${p}_has_bit $directive ${ShellCompDirective.FilterDirs}
        set _out_prefix ""
    end
    set -l _lines
    for comp in $comps; set -a _lines "$_out_prefix$comp"; end
    set -a _lines "$directiveLine"
    set --global ${p}_perform_completion_once_result $_lines
end`;

const dynFallback = (p: string, hasDynamic: boolean, prefixExpr: string) =>
  hasDynamic
    ? `        ${p}_dynamic ${prefixExpr}`
    : `        set --global ${p}_perform_completion_once_result ":${ShellCompDirective.NoFileComp}"`;

const emitFilterHelpers = (
  p: string,
  hasDynamic: boolean,
) => `function ${p}_emit_filtered --no-scope-shadowing
    set -l _prefix "$argv[1]"; set -l _cur "$argv[2]"; set -l _dir "$argv[3]"; set -l _skip_filter "$argv[4]"
    set -l _plen (string length -- "$_cur"); set -l _seen; set -l _lines
    for _item in $_emit_list
        set -l _val (string split -m 1 -- $_tab "$_item")[1]
        if test "$_skip_filter" -eq 0
            test $_plen -gt 0; and test (string sub -l $_plen -- "$_val") != "$_cur"; and continue
            contains -- "$_val" $_seen; and continue
            set -a _seen "$_val"
        end
        set -a _lines "$_prefix$_item"
    end
    set -a _lines ":$_dir"
    set --global ${p}_perform_completion_once_result $_lines
end

function ${p}_emit_flag_val --no-scope-shadowing
    set -l _fprefix "$argv[1]"; set -l _vcur "$argv[2]"
    if test "$_val_kind" = dynamic
${dynFallback(p, hasDynamic, '"$_fprefix"')}
        return
    end
    if test "$_val_kind" = none
        set --global ${p}_perform_completion_once_result ":${ShellCompDirective.NoFileComp}"; return
    end
    if ${p}_has_bit $_val_dir ${ShellCompDirective.FilterFileExt}; or ${p}_has_bit $_val_dir ${ShellCompDirective.FilterDirs}
        set -l _emit_list $_val_items; ${p}_emit_filtered "" "$_vcur" "$_val_dir" 1; return
    end
    if test -n "$_val_delim"; and string match -q -- "*$_val_delim*" "$_vcur"
        set -l _parts (string split -r -m 1 -- "$_val_delim" "$_vcur")
        set -l _head "$_parts[1]$_val_delim"; set -l _icur "$_parts[2]"
        set -l _picked (string split -- "$_val_delim" "$_parts[1]")
        set -l _emit_list
        for _item in $_val_items
            set -l _v (string split -m 1 -- $_tab "$_item")[1]
            not contains -- "$_v" $_picked; and set -a _emit_list "$_item"
        end
        ${p}_emit_filtered "$_fprefix$_head" "$_icur" "$_val_dir" 0
    else
        set -l _emit_list $_val_items; ${p}_emit_filtered "$_fprefix" "$_vcur" "$_val_dir" 0
    end
end`;

const emitSubcommandScan = (
  p: string,
) => `    set --global ${p}_inline_prefix ""
    set -l _tab (printf '\\t')
    set -l args (commandline -opc); set -l lastArg (commandline -ct); set -l prior $args[2..-1]
    set -l _node 0; set -l _matched_idx; set -l _next_node ""
    set -l _fl_name ""; set -l _fl_takes 0; set -l _fl_inline 0
    set -l _plen (count $prior); set -l _i 1
    while test $_i -le $_plen
        set -l _tok "$prior[$_i]"; set -l _tlen (string length -- "$_tok")
        if test "$_tok" = "--"
            break
        else if test $_tlen -gt 2; and string match -q -- "--*" "$_tok"
            set -l _rest (string sub -s 3 -- "$_tok"); set -l _has_eq 0; set -l _fname "$_rest"
            if string match -q -- "*=*" "$_rest"
                set _has_eq 1; set _fname (string split -m 1 -- "=" "$_rest")[1]
            end
            ${p}_flag_long $_node "$_fname"; or break
            set _i (math $_i + 1)
            test $_has_eq -eq 0; and test $_fl_takes -eq 1; and test $_i -le $_plen; and ${p}_can_consume $_node "$prior[$_i]"; and set _i (math $_i + 1)
            continue
        else if test $_tlen -ge 2; and string match -q -- "-*" "$_tok"; and ${p}_is_short_start $_node (string sub -s 2 -l 1 -- "$_tok")
            set -l _takes_next 0; set -l _bad_short 0
            for _j in (seq 2 $_tlen)
                if not ${p}_flag_short $_node (string sub -s $_j -l 1 -- "$_tok"); set _bad_short 1; break; end
                if test $_fl_inline -eq 1
                    test $_j -eq $_tlen; and test $_fl_takes -eq 1; and set _takes_next 1
                    break
                end
            end
            test $_bad_short -eq 1; and break
            set _i (math $_i + 1)
            test $_takes_next -eq 1; and test $_i -le $_plen; and ${p}_can_consume $_node "$prior[$_i]"; and set _i (math $_i + 1)
            continue
        end
        if ${p}_transition $_node "$_tok"
            set _node $_next_node; set -a _matched_idx $_i; set _i (math $_i + 1); continue
        end
        break
    end
    set -l _rem
    if test (count $_matched_idx) -eq 0
        set _rem $prior
    else
        for _idx in (seq 1 $_plen)
            not contains -- $_idx $_matched_idx; and set -a _rem "$prior[$_idx]"
        end
    end`;

const emitTargetArgvScan = (
  p: string,
) => `    set -l _used; set -l _words; set -l _dd_words
    set -l _after_dd 0; set -l _stopped 0; set -l _pending ""
    set -l _rlen (count $_rem); set _i 1
    while test $_i -le $_rlen
        set -l _tok "$_rem[$_i]"; set -l _tlen (string length -- "$_tok")
        if test "$_tok" = "--"
            set _after_dd 1
            test $_i -lt $_rlen; and set _dd_words $_rem[(math $_i + 1)..-1]
            break
        else if test $_tlen -gt 2; and string match -q -- "--*" "$_tok"
            set -l _rest (string sub -s 3 -- "$_tok"); set -l _has_eq 0; set -l _fname "$_rest"
            if string match -q -- "*=*" "$_rest"
                set _has_eq 1; set _fname (string split -m 1 -- "=" "$_rest")[1]
            end
            if not ${p}_flag_long $_node "$_fname"
                if test "$_stop" = "unknown-flag"; set _stopped 1; set -a _words $_rem[$_i..-1]; break; end
                set _i (math $_i + 1); continue
            end
            if test $_fl_inline -eq 1
                if test $_has_eq -eq 1; or test $_fl_takes -eq 0
                    set -a _used "$_fl_name"
                else if test (math $_i + 1) -le $_rlen; and ${p}_can_consume $_node "$_rem[(math $_i + 1)]"
                    set -a _used "$_fl_name"; set _i (math $_i + 1)
                else if test $_i -eq $_rlen
                    set _pending "$_fl_name"
                end
            else
                set -a _used "$_fl_name"
            end
            set _i (math $_i + 1); continue
        else if test $_tlen -ge 2; and string match -q -- "-*" "$_tok"; and ${p}_is_short_start $_node (string sub -s 2 -l 1 -- "$_tok")
            if test "$_stop" = "unknown-flag"
                set -l _all_known 1
                for _j in (seq 2 $_tlen)
                    if not ${p}_flag_short $_node (string sub -s $_j -l 1 -- "$_tok"); set _all_known 0; break; end
                    test $_fl_inline -eq 1; and break
                end
                if test $_all_known -eq 0; set _stopped 1; set -a _words $_rem[$_i..-1]; break; end
            end
            for _j in (seq 2 $_tlen)
                ${p}_flag_short $_node (string sub -s $_j -l 1 -- "$_tok"); or continue
                if test $_fl_inline -eq 0
                    set -a _used "$_fl_name"
                else
                    if test $_j -lt $_tlen; or test $_fl_takes -eq 0
                        set -a _used "$_fl_name"
                    else if test (math $_i + 1) -le $_rlen; and ${p}_can_consume $_node "$_rem[(math $_i + 1)]"
                        set -a _used "$_fl_name"; set _i (math $_i + 1)
                    else if test $_i -eq $_rlen
                        set _pending "$_fl_name"
                    end
                    break
                end
            end
            set _i (math $_i + 1); continue
        end
        if test "$_stop" = "first-positional"; set _stopped 1; set -a _words $_rem[$_i..-1]; break; end
        set -a _words "$_tok"; set _i (math $_i + 1)
    end`;

function emitDispatch(
  p: string,
  summary: SpecSummary,
  hasDynamic: boolean,
): string {
  const conflictCall =
    summary.nodesWithConflicts.length > 0 ? `\n    ${p}_conflicts $_node` : "";

  const helpBlock = summary.helpNode
    ? `\n    if test $_node -eq ${summary.helpNode.id}
        set -l _hnode 0
        for _w in $_words $_dd_words
            if not ${p}_transition $_hnode "$_w"
                set --global ${p}_perform_completion_once_result ":${ShellCompDirective.NoFileComp}"; return
            end
            set _hnode $_next_node
        end
        set -l _sub_items; ${p}_subcmds $_hnode 0; set -l _emit_list $_sub_items
        ${p}_emit_filtered "" "$lastArg" ${ShellCompDirective.NoFileComp} 0; return
    end`
    : "";

  const disabledBlock =
    summary.disabledNodes.length > 0
      ? `\n    switch $_node
        case ${summary.disabledNodes.map((n) => n.id).join(" ")}
            set -l _emit_list $_sub_items
            ${p}_emit_filtered "" "$lastArg" ${ShellCompDirective.NoFileComp} 0; return
    end`
      : "";

  return `    set -l _val_kind none; set -l _val_delim ""; set -l _val_dir ${ShellCompDirective.NoFileComp}; set -l _val_items
    if test -n "$_pending"
        ${p}_flag_val $_node "$_pending"; ${p}_emit_flag_val "" "$lastArg"; return
    end
    set -l _main_cnt (count $_words); set -l _dd_cnt (count $_dd_words); set -l _conf${conflictCall}
    if test $_after_dd -eq 0; and test $_stopped -eq 0
        if ${p}_match_inline $_node "$lastArg"
            set --global ${p}_inline_prefix "$_inline_lhs="
            ${p}_flag_val $_node "$_inline_hit"; ${p}_emit_flag_val "$_inline_lhs=" "$_inline_rhs"; return
        end
        if string match -q -- "-*" "$lastArg"
            set -l _out_items; ${p}_emit_flags $_node "$lastArg"; set -l _emit_list $_out_items
            ${p}_emit_filtered "" "$lastArg" ${ShellCompDirective.NoFileComp} 0; return
        end
    end${helpBlock}
    set -l _sub_items
    if test $_after_dd -eq 0; and test $_main_cnt -eq 0
        set -l _inc_alias 0; test -n "$lastArg"; and set _inc_alias 1
        ${p}_subcmds $_node $_inc_alias
    end${disabledBlock}
    ${p}_pos_val $_node
    if test "$_val_kind" = dynamic
${dynFallback(p, hasDynamic, '""')}
        return
    end
    if test "$_val_kind" = none
        set -l _emit_list $_sub_items; ${p}_emit_filtered "" "$lastArg" ${ShellCompDirective.NoFileComp} 0; return
    end
    if ${p}_has_bit $_val_dir ${ShellCompDirective.FilterFileExt}; or ${p}_has_bit $_val_dir ${ShellCompDirective.FilterDirs}
        set -l _emit_list $_val_items; ${p}_emit_filtered "" "$lastArg" "$_val_dir" 1; return
    end
    set -l _emit_list $_sub_items $_val_items
    ${p}_emit_filtered "" "$lastArg" "$_val_dir" 0`;
}

function emitPerformCompletion(
  p: string,
  summary: SpecSummary,
  hasDynamic: boolean,
): string {
  const stopCase =
    summary.stopNodes.length > 0
      ? `\n${fishSwitch(
          "$_node",
          summary.stopNodes.map(
            (n) =>
              `        case ${n.id}\n            set _stop ${n.stopParsing}`,
          ),
        )}`
      : "";

  const dynamicStopGuard = summary.hasDynamicStop
    ? `\n    if test "$_stop" = dynamic; and test (count $_rem) -gt 0
        set -l _dyn_prefix ""
        if not contains -- "--" $_rem; and ${p}_match_inline $_node "$lastArg"
            set _dyn_prefix "$_inline_lhs="
            set --global ${p}_inline_prefix "$_dyn_prefix"
        end
        ${p}_dynamic "$_dyn_prefix"; return
    end`
    : "";

  return `function ${p}_perform_completion
${emitSubcommandScan(p)}
    set -l _stop none${stopCase}${dynamicStopGuard}
${emitTargetArgvScan(p)}
${emitDispatch(p, summary, hasDynamic)}
end`;
}

const emitPrepareAndRegister = (
  p: string,
  qName: string,
) => `function ${p}_perform_completion_once
    test -n "$${p}_perform_completion_once_result"; and return 0
    ${p}_perform_completion
    test -n "$${p}_perform_completion_once_result"
end

function ${p}_clear_perform_completion_once_result
    set --erase ${p}_perform_completion_once_result ${p}_inline_prefix
end

function ${p}_requires_order_preservation
    ${p}_perform_completion_once; or return 1
    set -l directive (string sub --start 2 $${p}_perform_completion_once_result[-1])
    ${p}_has_bit "$directive" ${ShellCompDirective.KeepOrder}
end

function ${p}_prepare_completions
    set --erase ${p}_comp_results
    ${p}_perform_completion_once; or return 1
    set -l directive (string sub --start 2 $${p}_perform_completion_once_result[-1])
    set --global ${p}_comp_results $${p}_perform_completion_once_result[1..-2]
    set -l shellCompDirectiveError ${ShellCompDirective.Error}
    test -z "$directive"; and set directive 0
    ${p}_has_bit "$directive" $shellCompDirectiveError; and return 1

    set -l dirfilter 0
    ${p}_has_bit "$directive" ${ShellCompDirective.FilterDirs}; and set dirfilter 1
    if ${p}_has_bit "$directive" ${ShellCompDirective.FilterFileExt}; or test $dirfilter -eq 1
        set -l lastArg (commandline -ct); set -l flagPrefix "$${p}_inline_prefix"; set -l matchCur "$lastArg"
        test -n "$flagPrefix"; and set matchCur (string sub -s (math (string length -- "$flagPrefix") + 1) -- "$lastArg")
        set -l dirPrefix ""; set -l basePrefix "$matchCur"
        if string match -q -- "*/*" "$matchCur"
            set -l pathParts (string split -r -m 1 -- "/" "$matchCur")
            set dirPrefix "$pathParts[1]/"; set basePrefix "$pathParts[2]"
        end
        set -l searchDir "."; test -n "$dirPrefix"; and set searchDir "$dirPrefix"
        set -l extList
        for rawItem in $${p}_comp_results
            set -l ext (string trim -l -c '.' -- "$rawItem")
            test -n "$ext"; and set -a extList "$ext"
        end
        set -l matched
        if test -d "$searchDir"
            for entry in "$searchDir"/*
                test -e "$entry"; or continue
                set -l base (path basename -- "$entry")
                test -n "$basePrefix"; and not string match -q -- "$basePrefix*" "$base"; and continue
                if test -d "$entry"
                    set -a matched "$flagPrefix$dirPrefix$base/"
                else if test $dirfilter -eq 0
                    if test (count $extList) -eq 0
                        set -a matched "$flagPrefix$dirPrefix$base"
                    else
                        for ext in $extList
                            if string match -q -- "*.$ext" "$base"; set -a matched "$flagPrefix$dirPrefix$base"; break; end
                        end
                    end
                end
            end
        end
        set --global ${p}_comp_results $matched; return 0
    end

    set -l numComps (count $${p}_comp_results)
    if test $numComps -eq 0
        ${p}_has_bit "$directive" ${ShellCompDirective.NoFileComp}
        return
    end
    if ${p}_has_bit "$directive" ${ShellCompDirective.NoSpace}; and test $numComps -eq 1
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
complete -c ${qName} -k -n '${p}_requires_order_preservation && ${p}_prepare_completions' -f -a '$${p}_comp_results'`;

export function renderFishScript(spec: StaticCompletionSpec): string {
  const { name, bin, fn, hasDynamic, nodes } = spec;
  const p = `__${fn}`;
  const summary = summarizeSpec(spec);

  return [
    `# fish completion for ${sanitizeComment(name)} -*- shell-script -*-`,
    emitTransitions(p, nodes),
    emitFlagTable(`${p}_flag_long`, nodes, (n, f) =>
      f.longParseNames.map((k) => fishQuote(`${n.id}:${k}`)).join(" "),
    ),
    emitFlagTable(`${p}_flag_short`, nodes, (n, f) =>
      f.short ? fishQuote(`${n.id}:${f.short}`) : undefined,
    ),
    emitFlagValues(p, nodes),
    emitSubcommands(p, nodes),
    emitCompletableFlags(p, nodes),
    emitConflicts(p, summary.nodesWithConflicts),
    emitPositionalValues(p, nodes),
    emitRegexHelper(
      `${p}_can_consume`,
      DEFAULT_SHORT_START_RE,
      summary.digitNodes,
      shortStartPattern,
      true,
    ),
    emitRegexHelper(
      `${p}_is_short_start`,
      DEFAULT_SHORT_CHAR_RE,
      summary.digitNodes,
      shortStartCharPattern,
      false,
    ),
    emitBitAndInlineHelpers(p),
    hasDynamic ? emitDynamicHelper(p, bin) : "",
    emitFilterHelpers(p, hasDynamic),
    emitPerformCompletion(p, summary, hasDynamic),
    emitPrepareAndRegister(p, fishQuote(name)),
  ]
    .filter(Boolean)
    .join("\n\n");
}
