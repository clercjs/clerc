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
  psQuote,
  sanitizeComment,
  shortStartCharPattern,
  shortStartPattern,
  summarizeSpec,
} from "./utils";

const POS_INDEX_EXPR: Record<PositionalIndexSource, string> = {
  main: "$mainCnt",
  dd: "$ddCnt",
  combined: "($mainCnt + $ddCnt)",
};

const psCandidateExpr = (item: StaticCandidate): string =>
  `@{ V = ${psQuote(item.value)}; D = ${psQuote(item.description)} }`;

const psFlagObj = (flag: StaticFlagSpec): string =>
  `@{ Name = ${psQuote(flag.name)}; Takes = $${flag.takesValue}; Inline = $${flag.acceptsInlineValue} }`;

const psSwitch = (
  header: string,
  cases: readonly string[],
  fallback?: string,
): string =>
  [
    `        ${header} {`,
    ...cases,
    ...(fallback ? [`            default { ${fallback} }`] : []),
    "        }",
  ].join("\n");

function emitValueExpr(spec: StaticValueSpec, delimiter?: string): string {
  if (spec.kind !== "static") {
    return `@{ Kind = '${spec.kind}' }`;
  }
  const items = spec.candidates.map(psCandidateExpr).join(", ");
  const delimField = delimiter ? `; Delim = ${psQuote(delimiter)}` : "";

  return `@{ Kind = 'static'; Dir = ${spec.directive}; Items = @(${items})${delimField} }`;
}

const emitTransitions = (nodes: readonly StaticNodeSpec[]) =>
  `    function Get-Transition([int]$nid, [string]$tok) {\n${psSwitch(
    'switch -Exact -CaseSensitive ("$($nid):$tok")',
    nodes.flatMap((n) =>
      n.transitions.map(
        (tr) =>
          `            ${psQuote(`${n.id}:${tr.token}`)} { return ${tr.targetId} }`,
      ),
    ),
    "return -1",
  )}\n    }`;

const emitFlagTable = (
  sig: string,
  keyExpr: string,
  nodes: readonly StaticNodeSpec[],
  entry: (node: StaticNodeSpec, flag: StaticFlagSpec) => string | undefined,
) =>
  `    function ${sig} {\n${psSwitch(
    `switch -Exact -CaseSensitive (${keyExpr})`,
    nodes.flatMap((n) =>
      n.flags.flatMap((f) => {
        const line = entry(n, f);

        return line ? [`            ${line}`] : [];
      }),
    ),
    "return $null",
  )}\n    }`;

const emitFlagValues = (nodes: readonly StaticNodeSpec[]) =>
  `    function Get-FlagVal([int]$nid, [string]$cname) {\n${psSwitch(
    'switch -Exact -CaseSensitive ("$($nid):$cname")',
    nodes.flatMap((n) =>
      n.flags
        .filter((f) => f.value.kind !== "none")
        .map(
          (f) =>
            `            ${psQuote(`${n.id}:${f.name}`)} { return ${emitValueExpr(f.value, f.delimiter)} }`,
        ),
    ),
    "return @{ Kind = 'none' }",
  )}\n    }`;

const emitSubcommands = (nodes: readonly StaticNodeSpec[]) =>
  `    function Get-Subcmds([int]$nid, [bool]$incAliases) {\n${psSwitch(
    "switch ($nid)",
    nodes
      .filter((n) => n.visibleSubcommands.length + n.visibleAliases.length > 0)
      .map((n) => {
        const subs = n.visibleSubcommands.map(psCandidateExpr).join(", ");
        const aliases = n.visibleAliases.map(psCandidateExpr).join(", ");
        const aliasLine =
          n.visibleAliases.length > 0
            ? `\n                if ($incAliases) { $res += @(${aliases}) }`
            : "";

        return `            ${n.id} {\n                $res = @(${subs})${aliasLine}\n                return ,$res\n            }`;
      }),
    "return ,@()",
  )}\n    }`;

function emitCompletableFlags(nodes: readonly StaticNodeSpec[]): string {
  const cases = nodes.flatMap((node) => {
    const completable = node.flags.filter((f) => f.completable);
    if (completable.length === 0) {
      return [];
    }
    const body = completable.map((flag) => {
      const fkey = psQuote(flag.name);
      const conds = [
        ...(flag.repeatable ? [] : [`(-not $usedSet.Contains(${fkey}))`]),
        `(-not $confSet.Contains(${fkey}))`,
      ];
      const { longItems, lazyNeg, shortItem } = collectFlagCandidates(flag);

      return [
        `                if (${conds.join(" -and ")}) {`,
        "                    if (-not $isShortOnly) {",
        ...longItems.map(
          (item) =>
            `                        $res.Add(${psCandidateExpr(item)})`,
        ),
        ...(lazyNeg
          ? [
              `                        if ($showNeg) { $res.Add(${psCandidateExpr(lazyNeg)}) }`,
            ]
          : []),
        "                    }",
        ...(shortItem
          ? [
              `                    if (-not $isDd) { $res.Add(${psCandidateExpr(shortItem)}) }`,
            ]
          : []),
        "                }",
      ].join("\n");
    });

    return [`            ${node.id} {\n${body.join("\n")}\n            }`];
  });

  return `    function Get-Flags([int]$nid, [string]$c, $usedSet, $confSet) {
        $isDd = $c.StartsWith('--', [System.StringComparison]::Ordinal)
        $isShortOnly = (-not $isDd) -and ($c.Length -gt 1)
        $showNeg = $c.StartsWith('--no', [System.StringComparison]::Ordinal)
        $res = [System.Collections.Generic.List[object]]::new()
${psSwitch("switch ($nid)", cases)}
        return ,$res.ToArray()
    }`;
}

function emitConflicts(nodesWithConflicts: readonly StaticNodeSpec[]): string {
  if (nodesWithConflicts.length === 0) {
    return "";
  }
  const cases = nodesWithConflicts.map((node) => {
    const adds = node.conflictGroups.map(
      (g) =>
        `                $groups.Add([string[]]@(${g.map(psQuote).join(", ")}))`,
    );

    return `            ${node.id} {\n${adds.join("\n")}\n            }`;
  });

  return `    function Get-Conflicts([int]$nid, $usedSet) {
        $conf = [System.Collections.Generic.HashSet[string]]::new([System.StringComparer]::Ordinal)
        $groups = [System.Collections.Generic.List[string[]]]::new()
${psSwitch("switch ($nid)", cases)}
        foreach ($grp in $groups) {
            $hit = $false
            foreach ($m in $grp) { if ($usedSet.Contains($m)) { $hit = $true; break } }
            if ($hit) { foreach ($m in $grp) { if (-not $usedSet.Contains($m)) { [void]$conf.Add($m) } } }
        }
        return ,$conf
    }`;
}

function emitPositionalBranch(
  plan: PositionalBranchPlan,
  indent: string,
): string[] {
  if (plan.kind === "value") {
    return [`${indent}return ${emitValueExpr(plan.spec)}`];
  }
  const out = [`${indent}$aidx = ${POS_INDEX_EXPR[plan.index]}`];
  if (plan.variadic) {
    out.push(
      `${indent}if ($aidx -ge ${plan.args.length}) { $aidx = ${plan.args.length - 1} }`,
    );
  }
  out.push(
    `${indent}switch ($aidx) {`,
    ...plan.args.map(
      (arg, idx) =>
        `${indent}    ${idx} { return ${emitValueExpr(arg.value)} }`,
    ),
    !plan.variadic && plan.overflow.kind !== "none"
      ? `${indent}    default { return ${emitValueExpr(plan.overflow)} }`
      : `${indent}    default { return @{ Kind = 'none' } }`,
    `${indent}}`,
  );

  return out;
}

const emitPositionalValues = (nodes: readonly StaticNodeSpec[]) =>
  `    function Get-PosVal([int]$nid, [bool]$afterDd, [int]$mainCnt, [int]$ddCnt) {\n${psSwitch(
    "switch ($nid)",
    nodes.filter(hasPositionalValues).map((node) => {
      const plan = planNodePositionals(node);

      return [
        `            ${node.id} {`,
        "                if ($afterDd) {",
        ...emitPositionalBranch(plan.afterDd, "                    "),
        "                } else {",
        ...emitPositionalBranch(plan.beforeDd, "                    "),
        "                }",
        "            }",
      ].join("\n");
    }),
    "return @{ Kind = 'none' }",
  )}\n    }`;

function emitRegexHelper(
  fnName: string,
  paramName: string,
  op: "-cnotmatch" | "-cmatch",
  defaultRe: string,
  digitNodes: readonly StaticNodeSpec[],
  nodeRe: (node: StaticNodeSpec) => string,
): string {
  if (digitNodes.length === 0) {
    return `    function ${fnName}([int]$nid, [string]$${paramName}) { return ($${paramName} ${op} '${defaultRe}') }`;
  }
  const cases = digitNodes.map(
    (node) => `            ${node.id} { ${psQuote(nodeRe(node))} }`,
  );

  return `    function ${fnName}([int]$nid, [string]$${paramName}) {\n        $re = switch ($nid) {\n${cases.join("\n")}\n            default { '${defaultRe}' }\n        }\n        return ($${paramName} ${op} $re)\n    }`;
}

const INPUT_PARSING_BLOCK = `    $prior = [System.Collections.Generic.List[string]]::new()
    $cur = $WordToComplete
    $elems = $CommandAst.CommandElements
    for ($idx = 1; $idx -lt $elems.Count; $idx++) {
        $el = $elems[$idx]
        if ($el.Extent.EndOffset -lt $CursorPosition) {
            $txt = if ($el -is [System.Management.Automation.Language.StringConstantExpressionAst]) { $el.Value } else { $el.Extent.Text }
            $prior.Add($txt)
        } elseif ($el.Extent.StartOffset -le $CursorPosition -and $el.Extent.EndOffset -ge $CursorPosition) {
            if ($WordToComplete -eq '' -and $el.Extent.EndOffset -eq $CursorPosition) {
                $txt = if ($el -is [System.Management.Automation.Language.StringConstantExpressionAst]) { $el.Value } else { $el.Extent.Text }
                $cur = $txt
            } elseif ($el.Extent.Text -like '-*=*') {
                $cur = $el.Extent.Text
            }
        }
    }`;

const RUNTIME_HELPERS_BLOCK = `    function Filter-Items($items, [string]$prefix, [string]$curStr, [bool]$skipFilter) {
        $seen = [System.Collections.Generic.HashSet[string]]::new([System.StringComparer]::Ordinal)
        $out = [System.Collections.Generic.List[object]]::new()
        foreach ($it in $items) {
            $v = [string]$it.V
            if (-not $skipFilter) {
                if (-not $v.StartsWith($curStr, [System.StringComparison]::Ordinal)) { continue }
                if (-not $seen.Add($v)) { continue }
            }
            $out.Add(@{ Name = "$prefix$v"; Description = if ($it.D) { $it.D } else { ' ' } })
        }
        return ,$out.ToArray()
    }

    function Find-InlineFlag([int]$nid, [string]$tok) {
        if (-not ($tok -like '-*=*')) { return $null }
        $eqIdx = $tok.IndexOf('='); $lhs = $tok.Substring(0, $eqIdx); $rhs = $tok.Substring($eqIdx + 1)
        if ($lhs.StartsWith('--', [System.StringComparison]::Ordinal)) {
            $fl = Get-LongFlag $nid $lhs.Substring(2)
            if ($null -ne $fl -and $fl.Inline) { return @{ Name = $fl.Name; Flag = $lhs; Rhs = $rhs } }
        } elseif ($lhs.Length -ge 2 -and (Test-ShortStart $nid ([string]$lhs[1]))) {
            for ($j = 1; $j -lt $lhs.Length; $j++) {
                $fl = Get-ShortFlag $nid ([string]$lhs[$j])
                if ($null -eq $fl) { break }
                if ($fl.Inline) {
                    if ($j -eq $lhs.Length - 1) { return @{ Name = $fl.Name; Flag = $lhs; Rhs = $rhs } }
                    break
                }
            }
        }
        return $null
    }

    function Resolve-FlagVal($spec, [string]$vcur) {
        if ($spec.Kind -eq 'dynamic') { return @{ Dynamic = $true } }
        if ($spec.Kind -eq 'none') { return @{ Dynamic = $false; Dir = $ShellCompDirectiveNoFileComp; Items = @() } }
        $dir = [int]$spec.Dir
        if (($dir -band ($ShellCompDirectiveFilterFileExt -bor $ShellCompDirectiveFilterDirs)) -ne 0) {
            return @{ Dynamic = $false; Dir = $dir; Items = (Filter-Items $spec.Items '' $vcur $true) }
        }
        $delim = $spec.Delim
        if ($delim -and $vcur.Contains($delim)) {
            $lastIdx = $vcur.LastIndexOf($delim, [System.StringComparison]::Ordinal)
            $head = $vcur.Substring(0, $lastIdx + $delim.Length); $icur = $vcur.Substring($lastIdx + $delim.Length)
            $picked = [System.Collections.Generic.HashSet[string]]::new([string[]]$vcur.Substring(0, $lastIdx).Split([string[]]@($delim), [System.StringSplitOptions]::None), [System.StringComparer]::Ordinal)
            $avail = @($spec.Items | Where-Object { -not $picked.Contains([string]$_.V) })
            return @{ Dynamic = $false; Dir = $dir; Items = (Filter-Items $avail $head $icur $false) }
        }
        return @{ Dynamic = $false; Dir = $dir; Items = (Filter-Items $spec.Items '' $vcur $false) }
    }`;

const SUBCOMMAND_SCAN_BLOCK = `    $node = 0; $matched = [System.Collections.Generic.HashSet[int]]::new(); $i = 0
    while ($i -lt $prior.Count) {
        $tok = $prior[$i]
        if ($tok -ceq '--') { break }
        if ($tok.Length -gt 2 -and $tok.StartsWith('--', [System.StringComparison]::Ordinal)) {
            $rest = $tok.Substring(2); $eq = $rest.IndexOf('=')
            $fname = if ($eq -eq -1) { $rest } else { $rest.Substring(0, $eq) }
            $fl = Get-LongFlag $node $fname
            if ($null -eq $fl) { break }
            $i++
            if ($eq -eq -1 -and $fl.Takes -and $i -lt $prior.Count -and (Test-CanConsume $node $prior[$i])) { $i++ }
            continue
        }
        if ($tok.Length -ge 2 -and $tok[0] -eq '-' -and (Test-ShortStart $node ([string]$tok[1]))) {
            $takesNext = $false; $bad = $false
            for ($j = 1; $j -lt $tok.Length; $j++) {
                $fl = Get-ShortFlag $node ([string]$tok[$j])
                if ($null -eq $fl) { $bad = $true; break }
                if ($fl.Inline) { if ($j -eq $tok.Length - 1 -and $fl.Takes) { $takesNext = $true }; break }
            }
            if ($bad) { break }
            $i++
            if ($takesNext -and $i -lt $prior.Count -and (Test-CanConsume $node $prior[$i])) { $i++ }
            continue
        }
        $next = Get-Transition $node $tok
        if ($next -ge 0) { $node = $next; [void]$matched.Add($i); $i++; continue }
        break
    }
    $rem = [System.Collections.Generic.List[string]]::new()
    for ($i = 0; $i -lt $prior.Count; $i++) { if (-not $matched.Contains($i)) { $rem.Add($prior[$i]) } }`;

const TARGET_ARGV_SCAN_BLOCK = `        $used = [System.Collections.Generic.HashSet[string]]::new([System.StringComparer]::Ordinal)
        $words = [System.Collections.Generic.List[string]]::new()
        $ddWords = [System.Collections.Generic.List[string]]::new()
        $afterDd = $false; $stopped = $false; $pending = ''; $i = 0
        while ($i -lt $rem.Count) {
            $tok = $rem[$i]
            if ($tok -ceq '--') {
                $afterDd = $true
                for ($k = $i + 1; $k -lt $rem.Count; $k++) { $ddWords.Add($rem[$k]) }
                break
            }
            if ($tok.Length -gt 2 -and $tok.StartsWith('--', [System.StringComparison]::Ordinal)) {
                $rest = $tok.Substring(2); $eq = $rest.IndexOf('=')
                $fname = if ($eq -eq -1) { $rest } else { $rest.Substring(0, $eq) }
                $fl = Get-LongFlag $node $fname
                if ($null -eq $fl) {
                    if ($stop -eq 'unknown-flag') { $stopped = $true; for ($k = $i; $k -lt $rem.Count; $k++) { $words.Add($rem[$k]) }; break }
                    $i++; continue
                }
                if ($fl.Inline) {
                    if ($eq -ne -1 -or (-not $fl.Takes)) { [void]$used.Add($fl.Name) }
                    elseif ($i + 1 -lt $rem.Count -and (Test-CanConsume $node $rem[$i + 1])) { [void]$used.Add($fl.Name); $i++ }
                    elseif ($i -eq $rem.Count - 1) { $pending = $fl.Name }
                } else { [void]$used.Add($fl.Name) }
                $i++; continue
            }
            if ($tok.Length -ge 2 -and $tok[0] -eq '-' -and (Test-ShortStart $node ([string]$tok[1]))) {
                if ($stop -eq 'unknown-flag') {
                    $allKnown = $true
                    for ($j = 1; $j -lt $tok.Length; $j++) {
                        $fl = Get-ShortFlag $node ([string]$tok[$j])
                        if ($null -eq $fl) { $allKnown = $false; break }
                        if ($fl.Inline) { break }
                    }
                    if (-not $allKnown) { $stopped = $true; for ($k = $i; $k -lt $rem.Count; $k++) { $words.Add($rem[$k]) }; break }
                }
                for ($j = 1; $j -lt $tok.Length; $j++) {
                    $fl = Get-ShortFlag $node ([string]$tok[$j])
                    if ($null -eq $fl) { continue }
                    if (-not $fl.Inline) { [void]$used.Add($fl.Name) }
                    else {
                        if ($j + 1 -lt $tok.Length -or (-not $fl.Takes)) { [void]$used.Add($fl.Name) }
                        elseif ($i + 1 -lt $rem.Count -and (Test-CanConsume $node $rem[$i + 1])) { [void]$used.Add($fl.Name); $i++ }
                        elseif ($i -eq $rem.Count - 1) { $pending = $fl.Name }
                        break
                    }
                }
                $i++; continue
            }
            if ($stop -eq 'first-positional') { $stopped = $true; for ($k = $i; $k -lt $rem.Count; $k++) { $words.Add($rem[$k]) }; break }
            $words.Add($tok); $i++
        }`;

function emitParserAndDispatch(summary: SpecSummary): string {
  const stopExpr =
    summary.stopNodes.length > 0
      ? `$stop = switch ($node) {\n${summary.stopNodes.map((n) => `        ${n.id} { ${psQuote(n.stopParsing)} }`).join("\n")}\n        default { 'none' }\n    }`
      : `$stop = 'none'`;

  const dynamicStopGuard = summary.hasDynamicStop
    ? `\n    if ($stop -eq 'dynamic' -and $rem.Count -gt 0) {
        $useDynamic = $true
        if (-not ($rem -ccontains '--')) {
            $dynHit = Find-InlineFlag $node $cur
            if ($null -ne $dynHit) { $MatchedInline = $true; $Flag = $dynHit.Flag; $MatchCur = $dynHit.Rhs }
        }
    }`
    : "";

  const conflictInit =
    summary.nodesWithConflicts.length > 0
      ? "        $conf = Get-Conflicts $node $used"
      : "        $conf = [System.Collections.Generic.HashSet[string]]::new([System.StringComparer]::Ordinal)";

  const helpBlock = summary.helpNode
    ? `\n        if (-not $handled -and $node -eq ${summary.helpNode.id}) {
            $hnode = 0; $hmiss = $false
            foreach ($w in (@($words) + @($ddWords))) { $hn = Get-Transition $hnode $w; if ($hn -lt 0) { $hmiss = $true; break }; $hnode = $hn }
            if (-not $hmiss) { $Values = Filter-Items (Get-Subcmds $hnode $false) '' $cur $false }
            $Directive = $ShellCompDirectiveNoFileComp; $handled = $true
        }`
    : "";

  const disabledBlock =
    summary.disabledNodes.length > 0
      ? `\n            if ($node -in @(${summary.disabledNodes.map((n) => n.id).join(", ")})) {
                $Values = Filter-Items $subs '' $cur $false; $Directive = $ShellCompDirectiveNoFileComp; $handled = $true
            }`
      : "";

  return `${SUBCOMMAND_SCAN_BLOCK}
    ${stopExpr}
    $useDynamic = $false; [int]$Directive = $ShellCompDirectiveNoFileComp; [Array]$Values = @()
    $MatchedInline = $false; $Flag = ''; $MatchCur = $cur${dynamicStopGuard}
    if (-not $useDynamic) {
${TARGET_ARGV_SCAN_BLOCK}
${conflictInit}
        $handled = $false
        if ($pending -ne '') {
            $rv = Resolve-FlagVal (Get-FlagVal $node $pending) $cur
            if ($rv.Dynamic) { $useDynamic = $true } else { $Directive = $rv.Dir; $Values = $rv.Items }
            $handled = $true
        }
        if (-not $handled -and -not $afterDd -and -not $stopped) {
            $inlineHit = Find-InlineFlag $node $cur
            if ($null -ne $inlineHit) {
                $MatchedInline = $true; $Flag = $inlineHit.Flag; $MatchCur = $inlineHit.Rhs
                $rv = Resolve-FlagVal (Get-FlagVal $node $inlineHit.Name) $MatchCur
                if ($rv.Dynamic) { $useDynamic = $true } else { $Directive = $rv.Dir; $Values = $rv.Items }
                $handled = $true
            }
            if (-not $handled -and $cur.StartsWith('-', [System.StringComparison]::Ordinal)) {
                $Values = Filter-Items (Get-Flags $node $cur $used $conf) '' $cur $false
                $Directive = $ShellCompDirectiveNoFileComp; $handled = $true
            }
        }${helpBlock}
        if (-not $handled) {
            $subs = if (-not $afterDd -and $words.Count -eq 0) { Get-Subcmds $node ($cur.Length -gt 0) } else { @() }${disabledBlock}
            if (-not $handled) {
                $pv = Get-PosVal $node $afterDd $words.Count $ddWords.Count
                if ($pv.Kind -eq 'dynamic') { $useDynamic = $true }
                elseif ($pv.Kind -eq 'none') { $Values = Filter-Items $subs '' $cur $false; $Directive = $ShellCompDirectiveNoFileComp }
                else {
                    $Directive = [int]$pv.Dir
                    $skip = (($Directive -band ($ShellCompDirectiveFilterFileExt -bor $ShellCompDirectiveFilterDirs)) -ne 0)
                    $Values = if ($skip) { Filter-Items $pv.Items '' $cur $true } else { Filter-Items (@($subs) + @($pv.Items)) '' $cur $false }
                }
            }
        }
    }`;
}

const emitDynamicBlock = (bin: string) => `    if ($useDynamic) {
        $legacyEmpty = ($PSVersionTable.PSVersion.Major -lt 6) -or ($PSVersionTable.PSVersion.Major -eq 7 -and $PSVersionTable.PSVersion.Minor -lt 3) -or ($PSNativeCommandArgumentPassing -eq 'Legacy')
        $reqArgs = @($prior.ToArray() + @($cur) | ForEach-Object { if ($legacyEmpty -and $_ -eq '') { '""' } else { $_ } })
        $prevOutEnc = $null
        try { $prevOutEnc = [Console]::OutputEncoding; [Console]::OutputEncoding = [System.Text.Encoding]::UTF8 } catch {}
        try { $Out = & ${psQuote(bin)} complete '--' @reqArgs 2>$null } finally { if ($null -ne $prevOutEnc) { try { [Console]::OutputEncoding = $prevOutEnc } catch {} } }
        if (-not $Out) { return }
        $OutArr = @($Out); [int]$Directive = 0
        if ($OutArr.Count -gt 0 -and ([string]$OutArr[-1]) -cmatch '^:(\\d+)$') {
            $Directive = [int]$Matches[1]
            $OutArr = if ($OutArr.Count -gt 1) { $OutArr[0..($OutArr.Count - 2)] } else { @() }
        }
        [Array]$Values = @($OutArr | ForEach-Object {
            $ItemName, $Description = ([string]$_).Split([char[]]@("\`t"), 2)
            if (-not $Description) { $Description = ' ' }
            @{ Name = "$ItemName"; Description = "$Description" }
        })
        if ((($Directive -band ($ShellCompDirectiveFilterFileExt -bor $ShellCompDirectiveFilterDirs)) -eq 0)) {
            $Values = @($Values | Where-Object { $_.Name.StartsWith($MatchCur, [System.StringComparison]::Ordinal) })
        }
    }`;

const emitResultFormatting = (
  p: string,
) => `    if (($Directive -band $ShellCompDirectiveError) -ne 0) { return }
    if ((($Directive -band $ShellCompDirectiveFilterFileExt) -ne 0) -or (($Directive -band $ShellCompDirectiveFilterDirs) -ne 0)) {
        $isDirOnly = (($Directive -band $ShellCompDirectiveFilterDirs) -ne 0)
        $exts = @($Values | ForEach-Object { $e = $_.Name.TrimStart('.'); if ($e -ne '') { ".$e" } })
        $sepIdx = $MatchCur.LastIndexOfAny([char[]]@('/', '\\'))
        $dirPrefix = if ($sepIdx -ge 0) { $MatchCur.Substring(0, $sepIdx + 1) } else { '' }
        $basePrefix = if ($sepIdx -ge 0) { $MatchCur.Substring($sepIdx + 1) } else { $MatchCur }
        $searchDir = if ($dirPrefix -ne '') { $dirPrefix } else { '.' }
        if (Test-Path -LiteralPath $searchDir -PathType Container) {
            foreach ($entry in (Get-ChildItem -LiteralPath $searchDir -ErrorAction SilentlyContinue)) {
                if (-not $entry.Name.StartsWith($basePrefix, [System.StringComparison]::OrdinalIgnoreCase)) { continue }
                if (-not $entry.PSIsContainer) {
                    if ($isDirOnly) { continue }
                    if ($exts.Count -gt 0) {
                        $extMatch = $false
                        foreach ($ext in $exts) { if ($entry.Name.EndsWith($ext, [System.StringComparison]::OrdinalIgnoreCase)) { $extMatch = $true; break } }
                        if (-not $extMatch) { continue }
                    }
                }
                $rel = "$dirPrefix$($entry.Name)" + $(if ($entry.PSIsContainer) { '/' } else { '' })
                $full = if ($MatchedInline) { "$Flag=$rel" } else { $rel }
                $sp = if ($entry.PSIsContainer) { '' } else { ' ' }
                [System.Management.Automation.CompletionResult]::new(($full | ${p}_escapeStringWithSpecialChars) + $sp, $rel, 'ParameterValue', $(if ($entry.PSIsContainer) { 'Directory' } else { 'File' }))
            }
        }
        return
    }
    if ($MatchedInline) { $Values = @($Values | ForEach-Object { @{ Name = "$Flag=$($_.Name)"; Description = $_.Description } }) }
    $Space = if (($Directive -band $ShellCompDirectiveNoSpace) -ne 0) { '' } else { ' ' }
    if (($Directive -band $ShellCompDirectiveKeepOrder) -eq 0) { $Values = @($Values | Sort-Object -Property Name) }
    if (($Directive -band $ShellCompDirectiveNoFileComp) -ne 0 -and $Values.Length -eq 0) { ''; return }
    $Values | ForEach-Object {
        [System.Management.Automation.CompletionResult]::new(($_.Name | ${p}_escapeStringWithSpecialChars) + $Space, $_.Name, 'ParameterValue', $_.Description)
    }`;

export function renderPowerShellScript(spec: StaticCompletionSpec): string {
  const { name, bin, fn, hasDynamic, nodes } = spec;
  const p = `__${fn}`;
  const summary = summarizeSpec(spec);

  const body = [
    `    param($WordToComplete, $CommandAst, $CursorPosition)
    $ShellCompDirectiveError = ${ShellCompDirective.Error}; $ShellCompDirectiveNoSpace = ${ShellCompDirective.NoSpace}
    $ShellCompDirectiveNoFileComp = ${ShellCompDirective.NoFileComp}; $ShellCompDirectiveFilterFileExt = ${ShellCompDirective.FilterFileExt}
    $ShellCompDirectiveFilterDirs = ${ShellCompDirective.FilterDirs}; $ShellCompDirectiveKeepOrder = ${ShellCompDirective.KeepOrder}`,
    INPUT_PARSING_BLOCK,
    emitTransitions(nodes),
    emitFlagTable(
      "Get-LongFlag([int]$nid, [string]$fname)",
      '"$($nid):$fname"',
      nodes,
      (n, f) =>
        `{ $_ -cin @(${f.longParseNames.map((k) => psQuote(`${n.id}:${k}`)).join(", ")}) } { return ${psFlagObj(f)} }`,
    ),
    emitFlagTable(
      "Get-ShortFlag([int]$nid, [string]$ch)",
      '"$($nid):$ch"',
      nodes,
      (n, f) =>
        f.short
          ? `${psQuote(`${n.id}:${f.short}`)} { return ${psFlagObj(f)} }`
          : undefined,
    ),
    emitFlagValues(nodes),
    emitSubcommands(nodes),
    emitCompletableFlags(nodes),
    emitConflicts(summary.nodesWithConflicts),
    emitPositionalValues(nodes),
    emitRegexHelper(
      "Test-CanConsume",
      "tok",
      "-cnotmatch",
      DEFAULT_SHORT_START_RE,
      summary.digitNodes,
      shortStartPattern,
    ),
    emitRegexHelper(
      "Test-ShortStart",
      "ch",
      "-cmatch",
      DEFAULT_SHORT_CHAR_RE,
      summary.digitNodes,
      shortStartCharPattern,
    ),
    RUNTIME_HELPERS_BLOCK,
    emitParserAndDispatch(summary),
    hasDynamic ? emitDynamicBlock(bin) : "",
    emitResultFormatting(p),
  ]
    .filter(Boolean)
    .join("\n\n");

  return `# powershell completion for ${sanitizeComment(name)} -*- shell-script -*-

filter ${p}_escapeStringWithSpecialChars {
    $_ -replace '\\s|#|@|\\$|;|,|''|\\{|\\}|\\(|\\)|"|\\||<|>|&','\`$&'
}

[scriptblock]$${p}CompleterBlock = {
${body}
}

Register-ArgumentCompleter -Native -CommandName ${psQuote(name)} -ScriptBlock $${p}CompleterBlock`;
}
