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
  hasPositionalValues,
  planNodePositionals,
  shQuote,
  shortStartCharPattern,
  shortStartPattern,
  summarizeSpec,
} from "./utils";

const POS_INDEX_EXPR: Record<PositionalIndexSource, string> = {
  main: "_main_cnt",
  dd: "_dd_cnt",
  combined: "_main_cnt + _dd_cnt",
};

const candidateExpr = (item: StaticCandidate): string =>
  item.description
    ? `${shQuote(item.value)}$'\\t'${shQuote(item.description)}`
    : shQuote(item.value);

const flagAssign = (flag: StaticFlagSpec): string =>
  `_fl_name=${shQuote(flag.name)}; _fl_takes=${flag.takesValue ? 1 : 0}; _fl_inline=${flag.acceptsInlineValue ? 1 : 0}; return 0 ;;`;

const shCase = (expr: string, cases: readonly string[]): string =>
  cases.length > 0
    ? `    case ${expr} in\n${cases.join("\n")}\n    esac`
    : `    case ${expr} in\n    esac`;

function emitValueBody(spec: StaticValueSpec, indent: string): string[] {
  if (spec.kind !== "static") {
    return [`${indent}_val_kind=${spec.kind}`];
  }

  return [
    `${indent}_val_kind=static`,
    `${indent}_val_dir=${spec.directive}`,
    spec.candidates.length > 0
      ? `${indent}_val_items=(${spec.candidates.map(candidateExpr).join(" ")})`
      : `${indent}_val_items=()`,
  ];
}

const emitTransitions = (p: string, nodes: readonly StaticNodeSpec[]) =>
  `${p}_transition() {\n    _next_node=""\n${shCase(
    '"$1:$2"',
    nodes.flatMap((n) =>
      n.transitions.map(
        (tr) =>
          `        ${shQuote(`${n.id}:${tr.token}`)}) _next_node=${tr.targetId}; return 0 ;;`,
      ),
    ),
  )}\n    return 1\n}`;

const emitFlagTable = (
  name: string,
  nodes: readonly StaticNodeSpec[],
  patterns: (node: StaticNodeSpec, flag: StaticFlagSpec) => string | undefined,
) =>
  `${name}() {\n${shCase(
    '"$1:$2"',
    nodes.flatMap((n) =>
      n.flags.flatMap((f) => {
        const pat = patterns(n, f);

        return pat ? [`        ${pat}) ${flagAssign(f)}`] : [];
      }),
    ),
  )}\n    return 1\n}`;

const emitFlagValues = (p: string, nodes: readonly StaticNodeSpec[]) =>
  `${p}_flag_val() {\n    _val_kind=none; _val_delim=""; _val_dir=${ShellCompDirective.NoFileComp}; _val_items=()\n${shCase(
    '"$1:$2"',
    nodes.flatMap((n) =>
      n.flags
        .filter((f) => f.value.kind !== "none")
        .map((f) =>
          [
            `        ${shQuote(`${n.id}:${f.name}`)})`,
            ...(f.delimiter
              ? [`            _val_delim=${shQuote(f.delimiter)}`]
              : []),
            ...emitValueBody(f.value, "            "),
            "            ;;",
          ].join("\n"),
        ),
    ),
  )}\n}`;

const emitSubcommands = (p: string, nodes: readonly StaticNodeSpec[]) =>
  `${p}_subcmds() {\n    _sub_items=()\n${shCase(
    '"$1"',
    nodes
      .filter((n) => n.visibleSubcommands.length + n.visibleAliases.length > 0)
      .map((n) =>
        [
          `        ${n.id})`,
          ...(n.visibleSubcommands.length > 0
            ? [
                `            _sub_items=(${n.visibleSubcommands.map(candidateExpr).join(" ")})`,
              ]
            : []),
          ...(n.visibleAliases.length > 0
            ? [
                `            [[ "$2" == "1" ]] && _sub_items+=(${n.visibleAliases.map(candidateExpr).join(" ")})`,
              ]
            : []),
          "            ;;",
        ].join("\n"),
      ),
  )}\n}`;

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
      const conds = [
        ...(flag.repeatable ? [] : [`[[ "$_used" != *" ${flag.name} "* ]]`]),
        `[[ "$_conf" != *" ${flag.name} "* ]]`,
      ];
      const { longItems, lazyNeg, shortItem } = collectFlagCandidates(flag);

      return [
        `            if ${conds.join(" && ")}; then`,
        "                if (( _is_short_only == 0 )); then",
        `                    _out_items+=(${longItems.map(candidateExpr).join(" ")})`,
        ...(lazyNeg
          ? [
              `                    (( _show_neg )) && _out_items+=(${candidateExpr(lazyNeg)})`,
            ]
          : []),
        "                fi",
        ...(shortItem
          ? [
              `                (( _is_dd == 0 )) && _out_items+=(${candidateExpr(shortItem)})`,
            ]
          : []),
        "            fi",
      ].join("\n");
    });

    return [`        ${node.id})\n${body.join("\n")}\n            ;;`];
  });

  return `${p}_emit_flags() {
    local _nid="$1" _cur="$2" _is_dd=0 _is_short_only=0 _show_neg=0
    if [[ "$_cur" == --* ]]; then _is_dd=1; elif (( \${#_cur} > 1 )); then _is_short_only=1; fi
    [[ "$_cur" == --no* ]] && _show_neg=1
    _out_items=()
${shCase('"$_nid"', cases)}
}`;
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
      (g) => `            ${p}_mark_conflict ${g.map(shQuote).join(" ")}`,
    );

    return `        ${node.id})\n${calls.join("\n")}\n            ;;`;
  });

  return `${p}_mark_conflict() {
    local _m _hit=0
    for _m in "$@"; do [[ "$_used" == *" $_m "* ]] && { _hit=1; break; }; done
    (( _hit )) || return 0
    for _m in "$@"; do [[ "$_used" != *" $_m "* ]] && _conf+="$_m "; done
}

${p}_conflicts() {
${shCase('"$1"', cases)}
}`;
}

function emitPositionalBranch(
  plan: PositionalBranchPlan,
  indent: string,
): string[] {
  if (plan.kind === "value") {
    return emitValueBody(plan.spec, indent);
  }
  const out = [`${indent}local _aidx=$(( ${POS_INDEX_EXPR[plan.index]} ))`];
  if (plan.variadic) {
    out.push(
      `${indent}(( _aidx >= ${plan.args.length} )) && _aidx=${plan.args.length - 1}`,
    );
  }
  out.push(
    `${indent}case "$_aidx" in`,
    ...plan.args.flatMap((arg, idx) => [
      `${indent}    ${idx})`,
      ...emitValueBody(arg.value, `${indent}        `),
      `${indent}        ;;`,
    ]),
    ...(!plan.variadic && plan.overflow.kind !== "none"
      ? [
          `${indent}    *)`,
          ...emitValueBody(plan.overflow, `${indent}        `),
          `${indent}        ;;`,
        ]
      : []),
    `${indent}esac`,
  );

  return out;
}

const emitPositionalValues = (p: string, nodes: readonly StaticNodeSpec[]) =>
  `${p}_pos_val() {\n    _val_kind=none; _val_dir=${ShellCompDirective.NoFileComp}; _val_items=()\n${shCase(
    '"$1"',
    nodes.filter(hasPositionalValues).map((node) => {
      const plan = planNodePositionals(node);

      return [
        `        ${node.id})`,
        "            if (( _after_dd == 1 )); then",
        ...emitPositionalBranch(plan.afterDd, "                "),
        "            else",
        ...emitPositionalBranch(plan.beforeDd, "                "),
        "            fi",
        "            ;;",
      ].join("\n");
    }),
  )}\n}`;

function emitRegexHelper(
  name: string,
  defaultRe: string,
  digitNodes: readonly StaticNodeSpec[],
  nodeRe: (node: StaticNodeSpec) => string,
  negate: boolean,
): string {
  const matchExpr = negate ? '[[ ! "$2" =~ $_re ]]' : '[[ "$2" =~ $_re ]]';
  if (digitNodes.length === 0) {
    return `${name}() {\n    local _re='${defaultRe}'\n    ${matchExpr}\n}`;
  }
  const cases = digitNodes.map(
    (node) => `        ${node.id}) _re=${shQuote(nodeRe(node))} ;;`,
  );

  return `${name}() {\n    local _re='${defaultRe}'\n${shCase('"$1"', cases)}\n    ${matchExpr}\n}`;
}

const emitMatchInline = (p: string) => `${p}_match_inline() {
    _m_hit=""; _m_lhs=""; _m_rhs=""
    [[ "$2" == -*=* ]] || return 1
    local _lhs="\${2%%=*}" _rhs="\${2#*=}"
    if [[ "$_lhs" == --* ]]; then
        if ${p}_flag_long "$1" "\${_lhs:2}" && (( _fl_inline == 1 )); then
            _m_hit="$_fl_name"; _m_lhs="$_lhs"; _m_rhs="$_rhs"; return 0
        fi
    elif (( \${#_lhs} >= 2 )) && ${p}_is_short_start "$1" "\${_lhs:1:1}"; then
        local _llen=\${#_lhs} _j
        for (( _j=1; _j < _llen; _j++ )); do
            ${p}_flag_short "$1" "\${_lhs:_j:1}" || break
            if (( _fl_inline == 1 )); then
                if (( _j == _llen - 1 )); then _m_hit="$_fl_name"; _m_lhs="$_lhs"; _m_rhs="$_rhs"; return 0; fi
                break
            fi
        done
    fi
    return 1
}`;

function emitFilterHelpers(p: string, keepDescriptions: boolean): string {
  const outVar = keepDescriptions ? "_item" : "_val";

  return `${p}_filter_items() {
    local _prefix="$1" _cur="$2" _skip="$3" _tab=$'\\t' _seen=$'\\n' _item _val
    _result_items=()
    for _item in "\${_emit_list[@]}"; do
        _val="\${_item%%$_tab*}"
        if (( _skip == 0 )); then
            [[ "$_val" == "$_cur"* ]] || continue
            [[ "$_seen" == *$'\\n'"$_val"$'\\n'* ]] && continue
            _seen+="$_val"$'\\n'
        fi
        _result_items+=("\${_prefix}\${${outVar}}")
    done
}

${p}_apply_flag_val() {
    local _vcur="$1"
    if [[ "$_val_kind" == "dynamic" ]]; then _use_dynamic=1; return; fi
    if [[ "$_val_kind" == "none" ]]; then directive=${ShellCompDirective.NoFileComp}; _result_items=(); return; fi
    directive=$_val_dir
    if (( (directive & (${ShellCompDirective.FilterFileExt} | ${ShellCompDirective.FilterDirs})) != 0 )); then
        _emit_list=("\${_val_items[@]}")
        ${p}_filter_items "" "$_vcur" 1
        return
    fi
    if [[ -n "$_val_delim" && "$_vcur" == *"$_val_delim"* ]]; then
        local _icur="\${_vcur##*"$_val_delim"}"
        local _before="\${_vcur%"$_val_delim$_icur"}"
        local _head="\${_before}\${_val_delim}" _picked="\${_val_delim}\${_before}\${_val_delim}"
        local _tab=$'\\t' _item _v
        _emit_list=()
        for _item in "\${_val_items[@]}"; do
            _v="\${_item%%$_tab*}"
            [[ "$_picked" == *"$_val_delim$_v$_val_delim"* ]] && continue
            _emit_list+=("$_item")
        done
        ${p}_filter_items "$_head" "$_icur" 0
    else
        _emit_list=("\${_val_items[@]}")
        ${p}_filter_items "" "$_vcur" 0
    fi
}`;
}

const emitSubcommandScan = (
  p: string,
) => `    local _node=0 _next_node="" _fl_name="" _fl_takes=0 _fl_inline=0
    local _matched_set=" " _plen=\${#prior[@]} _i=0 _tok _tlen _rest _has_eq _fname _j _ch
    while (( _i < _plen )); do
        _tok="\${prior[_i]}"
        _tlen=\${#_tok}
        if [[ "$_tok" == "--" ]]; then
            break
        elif (( _tlen > 2 )) && [[ "$_tok" == --* ]]; then
            _rest="\${_tok:2}"; _has_eq=0; _fname="$_rest"
            [[ "$_rest" == *=* ]] && { _has_eq=1; _fname="\${_rest%%=*}"; }
            ${p}_flag_long "$_node" "$_fname" || break
            (( _i++ ))
            (( _has_eq == 0 && _fl_takes == 1 && _i < _plen )) && ${p}_can_consume "$_node" "\${prior[_i]}" && (( _i++ ))
            continue
        elif (( _tlen >= 2 )) && [[ "$_tok" == -* ]] && ${p}_is_short_start "$_node" "\${_tok:1:1}"; then
            local _takes_next=0 _bad_short=0
            for (( _j=1; _j < _tlen; _j++ )); do
                _ch="\${_tok:_j:1}"
                if ! ${p}_flag_short "$_node" "$_ch"; then _bad_short=1; break; fi
                if (( _fl_inline == 1 )); then
                    (( _j == _tlen - 1 && _fl_takes == 1 )) && _takes_next=1
                    break
                fi
            done
            (( _bad_short == 1 )) && break
            (( _i++ ))
            (( _takes_next == 1 && _i < _plen )) && ${p}_can_consume "$_node" "\${prior[_i]}" && (( _i++ ))
            continue
        fi
        if ${p}_transition "$_node" "$_tok"; then
            _node=$_next_node; _matched_set+="$_i "; (( _i++ ))
            continue
        fi
        break
    done

    local -a _rem=()
    if [[ "$_matched_set" == " " ]]; then
        _rem=("\${prior[@]}")
    else
        for (( _i=0; _i < _plen; _i++ )); do
            [[ "$_matched_set" != *" $_i "* ]] && _rem+=("\${prior[_i]}")
        done
    fi`;

const emitTargetArgvScan = (
  p: string,
) => `        local _used=" " _conf=" " _after_dd=0 _stopped=0 _pending=""
        local -a _words=() _dd_words=()
        local _rlen=\${#_rem[@]}
        _i=0
        while (( _i < _rlen )); do
            _tok="\${_rem[_i]}"
            _tlen=\${#_tok}
            if [[ "$_tok" == "--" ]]; then
                _after_dd=1
                (( _i + 1 < _rlen )) && _dd_words=("\${_rem[@]:_i+1}")
                break
            elif (( _tlen > 2 )) && [[ "$_tok" == --* ]]; then
                _rest="\${_tok:2}"; _has_eq=0; _fname="$_rest"
                [[ "$_rest" == *=* ]] && { _has_eq=1; _fname="\${_rest%%=*}"; }
                if ! ${p}_flag_long "$_node" "$_fname"; then
                    if [[ "$_stop" == "unknown-flag" ]]; then _stopped=1; _words+=("\${_rem[@]:_i}"); break; fi
                    (( _i++ )); continue
                fi
                if (( _fl_inline == 1 )); then
                    if (( _has_eq == 1 || _fl_takes == 0 )); then _used+="$_fl_name "
                    elif (( _i + 1 < _rlen )) && ${p}_can_consume "$_node" "\${_rem[_i+1]}"; then _used+="$_fl_name "; (( _i++ ))
                    elif (( _i == _rlen - 1 )); then _pending="$_fl_name"; fi
                else
                    _used+="$_fl_name "
                fi
                (( _i++ )); continue
            elif (( _tlen >= 2 )) && [[ "$_tok" == -* ]] && ${p}_is_short_start "$_node" "\${_tok:1:1}"; then
                if [[ "$_stop" == "unknown-flag" ]]; then
                    local _all_known=1
                    for (( _j=1; _j < _tlen; _j++ )); do
                        if ! ${p}_flag_short "$_node" "\${_tok:_j:1}"; then _all_known=0; break; fi
                        (( _fl_inline == 1 )) && break
                    done
                    if (( _all_known == 0 )); then _stopped=1; _words+=("\${_rem[@]:_i}"); break; fi
                fi
                for (( _j=1; _j < _tlen; _j++ )); do
                    ${p}_flag_short "$_node" "\${_tok:_j:1}" || continue
                    if (( _fl_inline == 0 )); then
                        _used+="$_fl_name "
                    else
                        if (( _j + 1 < _tlen || _fl_takes == 0 )); then _used+="$_fl_name "
                        elif (( _i + 1 < _rlen )) && ${p}_can_consume "$_node" "\${_rem[_i+1]}"; then _used+="$_fl_name "; (( _i++ ))
                        elif (( _i == _rlen - 1 )); then _pending="$_fl_name"; fi
                        break
                    fi
                done
                (( _i++ )); continue
            fi
            if [[ "$_stop" == "first-positional" ]]; then _stopped=1; _words+=("\${_rem[@]:_i}"); break; fi
            _words+=("$_tok")
            (( _i++ ))
        done`;

function emitDispatch(p: string, summary: SpecSummary): string {
  const conflictCall =
    summary.nodesWithConflicts.length > 0
      ? `\n        ${p}_conflicts "$_node"`
      : "";

  const helpBlock = summary.helpNode
    ? `\n        if (( _handled == 0 && _node == ${summary.helpNode.id} )); then
            local _hnode=0 _w _hmiss=0
            for _w in "\${_words[@]}" "\${_dd_words[@]}"; do
                if ! ${p}_transition "$_hnode" "$_w"; then _hmiss=1; break; fi
                _hnode=$_next_node
            done
            if (( _hmiss == 0 )); then
                ${p}_subcmds "$_hnode" 0; _emit_list=("\${_sub_items[@]}"); ${p}_filter_items "" "$cur" 0
            fi
            directive=${ShellCompDirective.NoFileComp}; _handled=1
        fi`
    : "";

  const disabledBlock =
    summary.disabledNodes.length > 0
      ? `\n            case "$_node" in
                ${summary.disabledNodes.map((n) => n.id).join("|")})
                    _emit_list=("\${_sub_items[@]}"); ${p}_filter_items "" "$cur" 0
                    directive=${ShellCompDirective.NoFileComp}; _handled=1 ;;
            esac`
      : "";

  return `        local _main_cnt=\${#_words[@]} _dd_cnt=\${#_dd_words[@]}${conflictCall}
        local _handled=0
        if [[ -n "$_pending" ]]; then
            ${p}_flag_val "$_node" "$_pending"; ${p}_apply_flag_val "$cur"; _handled=1
        fi
        if (( _handled == 0 && _after_dd == 0 && _stopped == 0 )); then
            if ${p}_match_inline "$_node" "$cur"; then
                _is_inline=1; _inline_prefix="\${_m_lhs}="; _inline_rhs="$_m_rhs"
                ${p}_flag_val "$_node" "$_m_hit"; ${p}_apply_flag_val "$_m_rhs"; _handled=1
            fi
            if (( _handled == 0 )) && [[ "$cur" == -* ]]; then
                ${p}_emit_flags "$_node" "$cur"; _emit_list=("\${_out_items[@]}")
                ${p}_filter_items "" "$cur" 0; directive=${ShellCompDirective.NoFileComp}; _handled=1
            fi
        fi${helpBlock}
        if (( _handled == 0 )); then
            if (( _after_dd == 0 && _main_cnt == 0 )); then
                local _inc_alias=0; [[ -n "$cur" ]] && _inc_alias=1
                ${p}_subcmds "$_node" "$_inc_alias"
            fi${disabledBlock}
            if (( _handled == 0 )); then
                ${p}_pos_val "$_node"
                if [[ "$_val_kind" == "dynamic" ]]; then
                    _use_dynamic=1
                elif [[ "$_val_kind" == "none" ]]; then
                    _emit_list=("\${_sub_items[@]}"); ${p}_filter_items "" "$cur" 0
                    directive=${ShellCompDirective.NoFileComp}
                else
                    directive=$_val_dir
                    if (( (directive & (${ShellCompDirective.FilterFileExt} | ${ShellCompDirective.FilterDirs})) != 0 )); then
                        _emit_list=("\${_val_items[@]}"); ${p}_filter_items "" "$cur" 1
                    else
                        _emit_list=("\${_sub_items[@]}" "\${_val_items[@]}"); ${p}_filter_items "" "$cur" 0
                    fi
                fi
            fi
        fi`;
}

export function emitBashZshCore(
  spec: StaticCompletionSpec,
  dialect: "bash" | "zsh",
): string {
  const p = `__${spec.fn}`;
  const summary = summarizeSpec(spec);
  const zshPrologue =
    dialect === "zsh" ? "    setopt local_options KSH_ARRAYS\n" : "";

  const stopCase =
    summary.stopNodes.length > 0
      ? `\n${shCase(
          '"$_node"',
          summary.stopNodes.map(
            (n) => `        ${n.id}) _stop=${shQuote(n.stopParsing)} ;;`,
          ),
        )}`
      : "";

  const dynamicStopGuard = summary.hasDynamicStop
    ? `\n    if [[ "$_stop" == "dynamic" ]] && (( \${#_rem[@]} > 0 )); then
        _use_dynamic=1
        local _has_dd=0 _rt
        for _rt in "\${_rem[@]}"; do [[ "$_rt" == "--" ]] && { _has_dd=1; break; }; done
        if (( _has_dd == 0 )) && ${p}_match_inline "$_node" "$cur"; then
            _is_inline=1; _inline_prefix="\${_m_lhs}="; _inline_rhs="$_m_rhs"
        fi
    fi`
    : "";

  return `${p}_core() {
${zshPrologue}${emitSubcommandScan(p)}

    local _stop=none${stopCase}
    _use_dynamic=0; _is_inline=0; _inline_prefix=""; _inline_rhs=""
    directive=${ShellCompDirective.NoFileComp}; _result_items=()
    local -a _emit_list=() _val_items=() _sub_items=() _out_items=()
    local _val_kind=none _val_delim="" _val_dir=${ShellCompDirective.NoFileComp} _m_hit="" _m_lhs="" _m_rhs=""${dynamicStopGuard}
    if (( _use_dynamic == 0 )); then
${emitTargetArgvScan(p)}

${emitDispatch(p, summary)}
    fi
}`;
}

export function emitBashZshHelpers(
  spec: StaticCompletionSpec,
  keepDescriptions: boolean,
): string {
  const { fn, nodes } = spec;
  const p = `__${fn}`;
  const summary = summarizeSpec(spec);

  return [
    emitTransitions(p, nodes),
    emitFlagTable(`${p}_flag_long`, nodes, (n, f) =>
      f.longParseNames.map((name) => shQuote(`${n.id}:${name}`)).join("|"),
    ),
    emitFlagTable(`${p}_flag_short`, nodes, (n, f) =>
      f.short ? shQuote(`${n.id}:${f.short}`) : undefined,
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
    emitMatchInline(p),
    emitFilterHelpers(p, keepDescriptions),
  ]
    .filter(Boolean)
    .join("\n\n");
}
