import { ShellCompDirective } from "../directives";
import type {
  StaticCandidate,
  StaticCompletionSpec,
  StaticNodeSpec,
  StaticValueSpec,
} from "../spec";
import {
  collectFlagCandidates,
  hasPositionalValues,
  psQuote,
  sanitizeComment,
  shortStartCharPattern,
  shortStartPattern,
} from "./utils";

const psCandidateExpr = (item: StaticCandidate): string =>
  `@{ V = ${psQuote(item.value)}; D = ${psQuote(item.description)} }`;

function emitValueExpr(spec: StaticValueSpec): string {
  if (spec.kind === "dynamic") {
    return `@{ Kind = 'dynamic' }`;
  }
  if (spec.kind === "none") {
    return `@{ Kind = 'none' }`;
  }
  const items = spec.candidates.map(psCandidateExpr).join(", ");

  return `@{ Kind = 'static'; Dir = ${spec.directive}; Items = @(${items}) }`;
}

export function renderPowerShellScript(spec: StaticCompletionSpec): string {
  const { name, bin, fn, hasDynamic, nodes } = spec;
  const p = `__${fn}`;
  const commentName = sanitizeComment(name);
  const lines: string[] = [];

  lines.push(`# powershell completion for ${commentName} -*- shell-script -*-

filter ${p}_escapeStringWithSpecialChars {
    $_ -replace '\\s|#|@|\\$|;|,|''|\\{|\\}|\\(|\\)|"|\\||<|>|&','\`$&'
}

[scriptblock]$${p}CompleterBlock = {
    param($WordToComplete, $CommandAst, $CursorPosition)

    $ShellCompDirectiveError = ${ShellCompDirective.Error}
    $ShellCompDirectiveNoSpace = ${ShellCompDirective.NoSpace}
    $ShellCompDirectiveNoFileComp = ${ShellCompDirective.NoFileComp}
    $ShellCompDirectiveFilterFileExt = ${ShellCompDirective.FilterFileExt}
    $ShellCompDirectiveFilterDirs = ${ShellCompDirective.FilterDirs}
    $ShellCompDirectiveKeepOrder = ${ShellCompDirective.KeepOrder}

    $prior = [System.Collections.Generic.List[string]]::new()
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
    }

    function Get-Transition([int]$nid, [string]$tok) {
        switch -Exact -CaseSensitive ("$($nid):$tok") {`);
  for (const node of nodes) {
    for (const tr of node.transitions) {
      lines.push(
        `            ${psQuote(`${node.id}:${tr.token}`)} { return ${tr.targetId} }`,
      );
    }
  }
  lines.push(`            default { return -1 }
        }
    }

    function Get-LongFlag([int]$nid, [string]$fname) {
        switch -Exact -CaseSensitive ("$($nid):$fname") {`);
  for (const node of nodes) {
    for (const flag of node.flags) {
      const patterns = flag.longParseNames
        .map((n) => psQuote(`${node.id}:${n}`))
        .join(", ");
      lines.push(
        `            { $_ -cin @(${patterns}) } { return @{ Name = ${psQuote(flag.name)}; Takes = $${flag.takesValue}; Inline = $${flag.acceptsInlineValue} } }`,
      );
    }
  }
  lines.push(`            default { return $null }
        }
    }

    function Get-ShortFlag([int]$nid, [string]$ch) {
        switch -Exact -CaseSensitive ("$($nid):$ch") {`);
  for (const node of nodes) {
    for (const flag of node.flags) {
      if (!flag.short) {
        continue;
      }
      lines.push(
        `            ${psQuote(`${node.id}:${flag.short}`)} { return @{ Name = ${psQuote(flag.name)}; Takes = $${flag.takesValue}; Inline = $${flag.acceptsInlineValue} } }`,
      );
    }
  }
  lines.push(`            default { return $null }
        }
    }

    function Get-FlagVal([int]$nid, [string]$cname) {
        switch -Exact -CaseSensitive ("$($nid):$cname") {`);
  for (const node of nodes) {
    for (const flag of node.flags) {
      if (flag.value.kind === "none") {
        continue;
      }
      const base = emitValueExpr(flag.value);
      const withDelim = flag.delimiter
        ? base.replace(/\}$/, `; Delim = ${psQuote(flag.delimiter)} }`)
        : base;
      lines.push(
        `            ${psQuote(`${node.id}:${flag.name}`)} { return ${withDelim} }`,
      );
    }
  }
  lines.push(`            default { return @{ Kind = 'none' } }
        }
    }

    function Get-Subcmds([int]$nid, [bool]$incAliases) {
        switch ($nid) {`);
  for (const node of nodes) {
    if (
      node.visibleSubcommands.length === 0 &&
      node.visibleAliases.length === 0
    ) {
      continue;
    }
    const subs = node.visibleSubcommands.map(psCandidateExpr).join(", ");
    const aliases = node.visibleAliases.map(psCandidateExpr).join(", ");
    const aliasLine =
      node.visibleAliases.length > 0
        ? `\n                if ($incAliases) { $res += @(${aliases}) }`
        : "";
    lines.push(
      `            ${node.id} {\n                $res = @(${subs})${aliasLine}\n                return ,$res\n            }`,
    );
  }
  lines.push(`            default { return ,@() }
        }
    }

    function Get-Flags([int]$nid, [string]$c, $usedSet, $confSet) {
        $isDd = $c.StartsWith('--', [System.StringComparison]::Ordinal)
        $isShortOnly = (-not $isDd) -and ($c.Length -gt 1)
        $showNeg = $c.StartsWith('--no', [System.StringComparison]::Ordinal)
        $res = [System.Collections.Generic.List[object]]::new()
        switch ($nid) {`);
  for (const node of nodes) {
    const completable = node.flags.filter((f) => f.completable);
    if (completable.length === 0) {
      continue;
    }
    lines.push(`            ${node.id} {`);
    for (const flag of completable) {
      const fkey = psQuote(`f:${flag.name}`);
      const conds = [
        ...(flag.repeatable ? [] : [`(-not $usedSet.Contains(${fkey}))`]),
        `(-not $confSet.Contains(${fkey}))`,
      ];
      const { longItems, lazyNeg, shortItem } = collectFlagCandidates(flag);
      lines.push(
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
      );
    }
    lines.push("            }");
  }
  lines.push(`        }
        return ,$res.ToArray()
    }
`);

  const nodesWithConflicts = nodes.filter((n) => n.conflictGroups.length > 0);
  if (nodesWithConflicts.length > 0) {
    const groupCases = nodesWithConflicts
      .map((node) => {
        const adds = node.conflictGroups
          .map(
            (g) =>
              `                $groups.Add([string[]]@(${g.map(psQuote).join(", ")}))`,
          )
          .join("\n");

        return `            ${node.id} {\n${adds}\n            }`;
      })
      .join("\n");
    lines.push(`    function Get-Conflicts([int]$nid, $usedSet, [int]$mainCnt, [int]$ddCnt) {
        $all = [System.Collections.Generic.HashSet[string]]::new($usedSet, [System.StringComparer]::Ordinal)
        for ($k = 0; $k -lt $mainCnt; $k++) { [void]$all.Add("m:$k") }
        for ($k = 0; $k -lt $ddCnt; $k++) { [void]$all.Add("d:$k") }
        $conf = [System.Collections.Generic.HashSet[string]]::new([System.StringComparer]::Ordinal)
        $groups = [System.Collections.Generic.List[string[]]]::new()
        switch ($nid) {
${groupCases}
        }
        foreach ($grp in $groups) {
            $hit = $false
            foreach ($m in $grp) { if ($all.Contains($m)) { $hit = $true; break } }
            if ($hit) { foreach ($m in $grp) { if (-not $all.Contains($m)) { [void]$conf.Add($m) } } }
        }
        return ,$conf
    }
`);
  }

  lines.push(
    "    function Get-PosVal([int]$nid, [bool]$afterDd, [int]$mainCnt, [int]$ddCnt, $confSet) {\n        switch ($nid) {",
  );
  for (const node of nodes) {
    if (!hasPositionalValues(node)) {
      continue;
    }
    lines.push(`            ${node.id} {`);
    function emitSlice(
      slice: StaticNodeSpec["mainArgs"],
      prefix: "m" | "d",
      idxExpr: string,
      indent: string,
    ): string[] {
      if (slice.length === 0) {
        return [`${indent}return ${emitValueExpr(node.overflowValue)}`];
      }
      const last = slice.at(-1)!;
      const out: string[] = [`${indent}$aidx = ${idxExpr}`];
      if (last.isVariadic) {
        out.push(
          `${indent}if ($aidx -ge ${slice.length}) { $aidx = ${slice.length - 1} }`,
        );
      }
      out.push(
        `${indent}if ($confSet.Contains("${prefix}:$aidx")) { return @{ Kind = 'none' } }`,
        `${indent}switch ($aidx) {`,
        ...slice.map(
          (arg, idx) =>
            `${indent}    ${idx} { return ${emitValueExpr(arg.value)} }`,
        ),
        !last.isVariadic && node.overflowValue.kind !== "none"
          ? `${indent}    default { return ${emitValueExpr(node.overflowValue)} }`
          : `${indent}    default { return @{ Kind = 'none' } }`,
        `${indent}}`,
      );

      return out;
    }

    lines.push("                if ($afterDd) {");
    if (node.ddArgs.length > 0) {
      lines.push(
        ...emitSlice(node.ddArgs, "d", "$ddCnt", "                    "),
      );
    } else if (node.hasDoubleDashToken) {
      lines.push(
        `                    return ${emitValueExpr(node.overflowValue)}`,
      );
    } else {
      lines.push(
        ...emitSlice(
          node.mainArgs,
          "m",
          "($mainCnt + $ddCnt)",
          "                    ",
        ),
      );
    }
    lines.push(
      "                } else {",
      ...emitSlice(node.mainArgs, "m", "$mainCnt", "                    "),
      "                }",
      "            }",
    );
  }
  lines.push(
    "            default { return @{ Kind = 'none' } }\n        }\n    }\n",
  );

  const digitNodes = nodes.filter((n) => n.hasDigitShort);
  const stopNodes = nodes.filter((n) => n.stopParsing !== "none");
  const hasDynamicStop = stopNodes.some((n) => n.stopParsing === "dynamic");
  const helpNode = nodes.find((n) => n.isBuiltinHelp);
  const disabledNodes = nodes.filter((n) => n.positionalsDisabled);

  function emitPsRegexHelper(
    fnName: string,
    paramName: string,
    op: "-cnotmatch" | "-cmatch",
    defaultRe: string,
    nodeRe: (node: StaticNodeSpec) => string,
  ): string {
    if (digitNodes.length === 0) {
      return `    function ${fnName}([int]$nid, [string]$${paramName}) {\n        return ($${paramName} ${op} '${defaultRe}')\n    }\n`;
    }
    const cases = digitNodes
      .map((node) => `            ${node.id} { ${psQuote(nodeRe(node))} }`)
      .join("\n");

    return `    function ${fnName}([int]$nid, [string]$${paramName}) {\n        $re = switch ($nid) {\n${cases}\n            default { '${defaultRe}' }\n        }\n        return ($${paramName} ${op} $re)\n    }\n`;
  }

  lines.push(
    emitPsRegexHelper(
      "Test-CanConsume",
      "tok",
      "-cnotmatch",
      "^(--|-[A-Za-z])",
      shortStartPattern,
    ),
    emitPsRegexHelper(
      "Test-ShortStart",
      "ch",
      "-cmatch",
      "^[A-Za-z]",
      shortStartCharPattern,
    ),
  );

  const stopExpr =
    stopNodes.length > 0
      ? `$stop = switch ($node) {\n${stopNodes.map((node) => `        ${node.id} { ${psQuote(node.stopParsing)} }`).join("\n")}\n        default { 'none' }\n    }`
      : `$stop = 'none'`;

  const dynamicStopGuard = hasDynamicStop
    ? `\n    if ($stop -eq 'dynamic' -and $rem.Count -gt 0) {
        $useDynamic = $true
        if (-not ($rem -ccontains '--')) {
            $dynHit = Find-InlineFlag $node $cur
            if ($null -ne $dynHit) {
                $MatchedInline = $true
                $Flag = $dynHit.Flag
                $MatchCur = $dynHit.Rhs
            }
        }
    }`
    : "";

  const conflictInit =
    nodesWithConflicts.length > 0
      ? "        $conf = Get-Conflicts $node $used $words.Count $ddWords.Count"
      : "        $conf = [System.Collections.Generic.HashSet[string]]::new([System.StringComparer]::Ordinal)";

  const helpBlock = helpNode
    ? `\n        if (-not $handled -and $node -eq ${helpNode.id}) {
            $hnode = 0; $hmiss = $false
            foreach ($w in (@($words) + @($ddWords))) { $hn = Get-Transition $hnode $w; if ($hn -lt 0) { $hmiss = $true; break }; $hnode = $hn }
            if (-not $hmiss) { $Values = Filter-Items (Get-Subcmds $hnode $false) '' $cur $false }
            $Directive = $ShellCompDirectiveNoFileComp
            $handled = $true
        }`
    : "";

  const disabledBlock =
    disabledNodes.length > 0
      ? `\n            if ($node -in @(${disabledNodes.map((n) => n.id).join(", ")})) {
                $Values = Filter-Items $subs '' $cur $false
                $Directive = $ShellCompDirectiveNoFileComp
                $handled = $true
            }`
      : "";

  const dynamicBlock = hasDynamic
    ? `\n    if ($useDynamic) {
        $legacyEmpty = ($PSVersionTable.PSVersion.Major -lt 6) -or ($PSVersionTable.PSVersion.Major -eq 7 -and $PSVersionTable.PSVersion.Minor -lt 3) -or ($PSNativeCommandArgumentPassing -eq 'Legacy')
        $reqArgs = @($prior.ToArray() + @($cur) | ForEach-Object { if ($legacyEmpty -and $_ -eq '') { '""' } else { $_ } })
        $prevOutEnc = $null
        try {
            $prevOutEnc = [Console]::OutputEncoding
            [Console]::OutputEncoding = [System.Text.Encoding]::UTF8
        } catch {}
        try {
            $Out = & ${psQuote(bin)} complete '--' @reqArgs 2>$null
        } finally {
            if ($null -ne $prevOutEnc) {
                try { [Console]::OutputEncoding = $prevOutEnc } catch {}
            }
        }
        if (-not $Out) { return }
        $OutArr = @($Out)
        [int]$Directive = 0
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
    }\n`
    : "";

  lines.push(`    function Filter-Items($items, [string]$prefix, [string]$curStr, [bool]$skipFilter) {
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
        $eqIdx = $tok.IndexOf('=')
        $lhs = $tok.Substring(0, $eqIdx)
        $rhs = $tok.Substring($eqIdx + 1)
        if ($lhs.StartsWith('--', [System.StringComparison]::Ordinal)) {
            $fl = Get-LongFlag $nid $lhs.Substring(2)
            if ($null -ne $fl -and $fl.Inline) {
                return @{ Name = $fl.Name; Flag = $lhs; Rhs = $rhs }
            }
        } elseif ($lhs.Length -ge 2 -and (Test-ShortStart $nid ([string]$lhs[1]))) {
            for ($j = 1; $j -lt $lhs.Length; $j++) {
                $fl = Get-ShortFlag $nid ([string]$lhs[$j])
                if ($null -eq $fl) { break }
                if ($fl.Inline) {
                    if ($j -eq $lhs.Length - 1) {
                        return @{ Name = $fl.Name; Flag = $lhs; Rhs = $rhs }
                    }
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
        $skip = (($dir -band ($ShellCompDirectiveFilterFileExt -bor $ShellCompDirectiveFilterDirs)) -ne 0)
        if ($skip) {
            return @{ Dynamic = $false; Dir = $dir; Items = (Filter-Items $spec.Items '' $vcur $true) }
        }
        $delim = $spec.Delim
        if ($delim -and $vcur.Contains($delim)) {
            $lastIdx = $vcur.LastIndexOf($delim, [System.StringComparison]::Ordinal)
            $head = $vcur.Substring(0, $lastIdx + $delim.Length)
            $icur = $vcur.Substring($lastIdx + $delim.Length)
            $picked = [System.Collections.Generic.HashSet[string]]::new([string[]]$vcur.Substring(0, $lastIdx).Split([string[]]@($delim), [System.StringSplitOptions]::None), [System.StringComparer]::Ordinal)
            $avail = @($spec.Items | Where-Object { -not $picked.Contains([string]$_.V) })
            return @{ Dynamic = $false; Dir = $dir; Items = (Filter-Items $avail $head $icur $false) }
        }
        return @{ Dynamic = $false; Dir = $dir; Items = (Filter-Items $spec.Items '' $vcur $false) }
    }

    $node = 0
    $matched = [System.Collections.Generic.HashSet[int]]::new()
    $i = 0
    while ($i -lt $prior.Count) {
        $tok = $prior[$i]
        if ($tok -ceq '--') { break }
        if ($tok.Length -gt 2 -and $tok.StartsWith('--', [System.StringComparison]::Ordinal)) {
            $rest = $tok.Substring(2)
            $eq = $rest.IndexOf('=')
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
    for ($i = 0; $i -lt $prior.Count; $i++) { if (-not $matched.Contains($i)) { $rem.Add($prior[$i]) } }

    ${stopExpr}

    $useDynamic = $false
    [int]$Directive = $ShellCompDirectiveNoFileComp
    [Array]$Values = @()
    $MatchedInline = $false
    $Flag = ''
    $MatchCur = $cur${dynamicStopGuard}
    if (-not $useDynamic) {
        $used = [System.Collections.Generic.HashSet[string]]::new([System.StringComparer]::Ordinal)
        $words = [System.Collections.Generic.List[string]]::new()
        $ddWords = [System.Collections.Generic.List[string]]::new()
        $afterDd = $false; $stopped = $false; $pending = ''
        $i = 0
        while ($i -lt $rem.Count) {
            $tok = $rem[$i]
            if ($tok -ceq '--') {
                $afterDd = $true
                for ($k = $i + 1; $k -lt $rem.Count; $k++) { $ddWords.Add($rem[$k]) }
                break
            }
            if ($tok.Length -gt 2 -and $tok.StartsWith('--', [System.StringComparison]::Ordinal)) {
                $rest = $tok.Substring(2)
                $eq = $rest.IndexOf('=')
                $fname = if ($eq -eq -1) { $rest } else { $rest.Substring(0, $eq) }
                $fl = Get-LongFlag $node $fname
                if ($null -eq $fl) {
                    if ($stop -eq 'unknown-flag') {
                        $stopped = $true
                        for ($k = $i; $k -lt $rem.Count; $k++) { $words.Add($rem[$k]) }
                        break
                    }
                    $i++; continue
                }
                if ($fl.Inline) {
                    if ($eq -ne -1 -or (-not $fl.Takes)) { [void]$used.Add("f:$($fl.Name)") }
                    elseif ($i + 1 -lt $rem.Count -and (Test-CanConsume $node $rem[$i + 1])) { [void]$used.Add("f:$($fl.Name)"); $i++ }
                    elseif ($i -eq $rem.Count - 1) { $pending = $fl.Name }
                } else { [void]$used.Add("f:$($fl.Name)") }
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
                    if (-not $allKnown) {
                        $stopped = $true
                        for ($k = $i; $k -lt $rem.Count; $k++) { $words.Add($rem[$k]) }
                        break
                    }
                }
                for ($j = 1; $j -lt $tok.Length; $j++) {
                    $fl = Get-ShortFlag $node ([string]$tok[$j])
                    if ($null -eq $fl) { continue }
                    if (-not $fl.Inline) { [void]$used.Add("f:$($fl.Name)") }
                    else {
                        if ($j + 1 -lt $tok.Length -or (-not $fl.Takes)) { [void]$used.Add("f:$($fl.Name)") }
                        elseif ($i + 1 -lt $rem.Count -and (Test-CanConsume $node $rem[$i + 1])) { [void]$used.Add("f:$($fl.Name)"); $i++ }
                        elseif ($i -eq $rem.Count - 1) { $pending = $fl.Name }
                        break
                    }
                }
                $i++; continue
            }
            if ($stop -eq 'first-positional') {
                $stopped = $true
                for ($k = $i; $k -lt $rem.Count; $k++) { $words.Add($rem[$k]) }
                break
            }
            $words.Add($tok); $i++
        }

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
                $MatchedInline = $true
                $Flag = $inlineHit.Flag
                $MatchCur = $inlineHit.Rhs
                $rv = Resolve-FlagVal (Get-FlagVal $node $inlineHit.Name) $MatchCur
                if ($rv.Dynamic) { $useDynamic = $true } else { $Directive = $rv.Dir; $Values = $rv.Items }
                $handled = $true
            }
            if (-not $handled -and $cur.StartsWith('-', [System.StringComparison]::Ordinal)) {
                $Values = Filter-Items (Get-Flags $node $cur $used $conf) '' $cur $false
                $Directive = $ShellCompDirectiveNoFileComp
                $handled = $true
            }
        }${helpBlock}
        if (-not $handled) {
            $subs = if (-not $afterDd -and $words.Count -eq 0) { Get-Subcmds $node ($cur.Length -gt 0) } else { @() }${disabledBlock}
            if (-not $handled) {
                $pv = Get-PosVal $node $afterDd $words.Count $ddWords.Count $conf
                if ($pv.Kind -eq 'dynamic') { $useDynamic = $true }
                elseif ($pv.Kind -eq 'none') {
                    $Values = Filter-Items $subs '' $cur $false
                    $Directive = $ShellCompDirectiveNoFileComp
                } else {
                    $Directive = [int]$pv.Dir
                    $skip = (($Directive -band ($ShellCompDirectiveFilterFileExt -bor $ShellCompDirectiveFilterDirs)) -ne 0)
                    $Values = if ($skip) { Filter-Items $pv.Items '' $cur $true } else { Filter-Items (@($subs) + @($pv.Items)) '' $cur $false }
                }
            }
        }
    }${dynamicBlock}
    if (($Directive -band $ShellCompDirectiveError) -ne 0) { return }
    if ((($Directive -band $ShellCompDirectiveFilterFileExt) -ne 0) -or
        (($Directive -band $ShellCompDirectiveFilterDirs) -ne 0)) {
        $isDirOnly = (($Directive -band $ShellCompDirectiveFilterDirs) -ne 0)
        $exts = @($Values | ForEach-Object {
            $e = $_.Name.TrimStart('.')
            if ($e -ne '') { ".$e" }
        })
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
                        foreach ($ext in $exts) {
                            if ($entry.Name.EndsWith($ext, [System.StringComparison]::OrdinalIgnoreCase)) {
                                $extMatch = $true
                                break
                            }
                        }
                        if (-not $extMatch) { continue }
                    }
                }
                $rel = "$dirPrefix$($entry.Name)" + $(if ($entry.PSIsContainer) { '/' } else { '' })
                $full = if ($MatchedInline) { "$Flag=$rel" } else { $rel }
                $sp = if ($entry.PSIsContainer) { '' } else { ' ' }
                [System.Management.Automation.CompletionResult]::new(
                    ($full | ${p}_escapeStringWithSpecialChars) + $sp,
                    $rel,
                    'ParameterValue',
                    $(if ($entry.PSIsContainer) { 'Directory' } else { 'File' })
                )
            }
        }
        return
    }

    if ($MatchedInline) {
        $Values = @($Values | ForEach-Object { @{ Name = "$Flag=$($_.Name)"; Description = $_.Description } })
    }

    $Space = if (($Directive -band $ShellCompDirectiveNoSpace) -ne 0) { '' } else { ' ' }
    if (($Directive -band $ShellCompDirectiveKeepOrder) -eq 0) {
        $Values = @($Values | Sort-Object -Property Name)
    }

    if (($Directive -band $ShellCompDirectiveNoFileComp) -ne 0 -and $Values.Length -eq 0) {
        ''
        return
    }

    $Values | ForEach-Object {
        [System.Management.Automation.CompletionResult]::new(
            ($_.Name | ${p}_escapeStringWithSpecialChars) + $Space,
            $_.Name,
            'ParameterValue',
            $_.Description
        )
    }
}

Register-ArgumentCompleter -Native -CommandName ${psQuote(name)} -ScriptBlock $${p}CompleterBlock`);

  return lines.join("\n");
}
