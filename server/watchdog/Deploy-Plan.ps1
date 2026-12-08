<#
.SYNOPSIS
  Décision du déploiement (pure, sans effet) : faut-il redémarrer le serveur, ou suffit-il de remplacer la page ?
.DESCRIPTION
  Le serveur de production tourne sur une COPIE d'un commit (Install-NodeWatchdog.ps1, git archive) et relit la page
  (page/) sur disque à chaque requête ; la page ouverte repère que ses fichiers ont changé et se recharge seule. Un
  déploiement qui ne touche que page/ n'a donc pas à arrêter le serveur — l'arrêter, c'est une coupure pour rien.

  Est « du serveur » tout ce que la copie contient en dehors de page/, plus le pilote (compilé dans la copie) :
  server/src, server/package.json, server/watchdog, server/scripts, driver, legacy. Le reste (tests, README,
  workflows…) n'est pas dans la copie : il ne compte pas.
#>

$script:ServerPaths = @('server/src/', 'server/package.json', 'server/watchdog/', 'server/scripts/', 'driver/', 'legacy/')

<# Fichiers modifiés entre deux commits → 'none' (rien qui concerne la copie), 'page' (page seule) ou 'restart'. #>
function Get-DeployPlan([string[]]$Changed) {
    $files = @($Changed | Where-Object { $_ } | ForEach-Object { $_.Trim().Replace('\', '/') })
    foreach ($f in $files) { foreach ($p in $script:ServerPaths) { if ($f -eq $p.TrimEnd('/') -or $f.StartsWith($p)) { return 'restart' } } }
    if ($files | Where-Object { $_.StartsWith('page/') }) { return 'page' }
    return 'none'
}

<# Commit inscrit dans DEPLOYED.txt de la copie (première ligne « commit <sha> … »), ou $null. #>
function Get-DeployedCommit([string]$RunDir) {
    $f = Join-Path $RunDir 'DEPLOYED.txt'
    if (-not (Test-Path $f)) { return $null }
    $first = @(Get-Content $f -TotalCount 1)[0]
    if ("$first" -match '^commit ([0-9a-f]{40})\b') { return $Matches[1] }
    return $null
}

<# Scripts de la page qui ne se compilent pas (node --check) → une ligne par fichier en erreur, vide si tout va bien.
   Une page dont app.js ne se compile pas répond 200 mais reste VIDE : ni le ping ni le démarrage ne le voient. Le
   déploiement la refuse donc AVANT la coupure, sur la copie préparée — la page en service n'est pas touchée. #>
function Test-PageScripts([string]$PageDir) {
    if (-not (Test-Path $PageDir)) { return @() }
    $node = (Get-Command node -ErrorAction SilentlyContinue).Source
    if (-not $node) { throw 'node introuvable dans le PATH : impossible de vérifier la page.' }
    $errors = @()
    foreach ($f in Get-ChildItem $PageDir -File -Recurse -Include '*.js', '*.mjs', '*.cjs') {
        $out = & $node --check $f.FullName 2>&1 | ForEach-Object { "$_" }
        if ($LASTEXITCODE) {
            $where = @($out | Where-Object { $_ -match ':\d+\s*$' })[0]
            $what = @($out | Where-Object { $_ -match '^\w*Error\b' })[0]
            $errors += "$($f.FullName.Substring($PageDir.TrimEnd('\', '/').Length + 1)) : $(if ($what) { $what } else { 'node --check en échec' })$(if ($where) { " ($($where.Trim()))" })"
        }
    }
    return $errors
}

<# Version d'un commit, affichée dans la page : « majeur.mineur » de server/package.json + rang du commit dans
   l'historique — un merge (squashé) dans main = +1, rien à tenir à la main. Hors de main : suffixe « +<sha court> ». #>
function Get-CommitVersion([string]$Repo, [string]$Head) {
    $n = "$(git -C $Repo rev-list --count $Head)".Trim()
    if ($LASTEXITCODE -or $n -notmatch '^\d+$') { throw 'git rev-list en échec' }
    $base = '0.0'
    try { $pkg = (git -C $Repo show "${Head}:server/package.json") -join "`n" | ConvertFrom-Json; if ("$($pkg.version)" -match '^(\d+\.\d+)') { $base = $Matches[1] } } catch { }
    git -C $Repo merge-base --is-ancestor $Head origin/main 2>$null
    if ($LASTEXITCODE) { return "$base.$n+$($Head.Substring(0, 7))" }
    return "$base.$n"
}

<# Met la copie en service au niveau de $Head sans arrêter le serveur : page/ remplacée (plan 'page'), puis
   DEPLOYED.txt réécrit — la copie correspond désormais à $Head, base du prochain déploiement. #>
function Update-RunCopy([string]$Repo, [string]$Head, [string]$RunDir, [string]$Plan, [string]$Running) {
    if ($Plan -eq 'page') {
        $zip = Join-Path $env:TEMP "sessions-desk-page-$($Head.Substring(0, 7)).zip"; $tmp = Join-Path $RunDir 'page.new'
        if (Test-Path $tmp) { Remove-Item $tmp -Recurse -Force }
        git -C $Repo archive --format=zip -o $zip $Head page
        if ($LASTEXITCODE -ne 0) { throw 'git archive en échec' }
        Expand-Archive $zip $tmp -Force; Remove-Item $zip
        $new = Join-Path $tmp 'page'; $dst = Join-Path $RunDir 'page'
        $broken = @(Test-PageScripts $new)
        if ($broken) {
            Remove-Item $tmp -Recurse -Force
            throw "déploiement RENONCÉ : la page de $($Head.Substring(0, 10)) ne se compile pas — $($broken -join ' ; '). La page en service n'a pas été touchée."
        }
        # Fichier par fichier, écrit à côté puis renommé : le serveur ne sert jamais un app.js à moitié copié.
        foreach ($f in Get-ChildItem $new -File -Recurse) {
            $t = Join-Path $dst $f.FullName.Substring($new.Length + 1)
            $null = New-Item -ItemType Directory -Force (Split-Path $t -Parent)
            Copy-Item $f.FullName "$t.tmp" -Force
            for ($i = 0; ; $i++) { try { Move-Item "$t.tmp" $t -Force; break } catch { if ($i -ge 20) { throw }; Start-Sleep -Milliseconds 100 } }
        }
        foreach ($f in Get-ChildItem $dst -File -Recurse) { if (-not (Test-Path (Join-Path $new $f.FullName.Substring($dst.Length + 1)))) { Remove-Item $f.FullName -Force } }
        Remove-Item $tmp -Recurse -Force
    }
    # La copie correspond désormais à $Head : c'est la base du prochain déploiement.
    $onMain = (git -C $Repo rev-parse origin/main).Trim() -eq $Head
    $lines = @(Get-Content (Join-Path $RunDir 'DEPLOYED.txt'))
    $lines[0] = "commit $Head$(if ($onMain) { ' (origin/main)' } else { ' (PAS origin/main)' })"
    $lines = @($lines[0], "version $(Get-CommitVersion $Repo $Head)") + @($lines | Select-Object -Skip 1 | Where-Object { $_ -notmatch '^version ' })
    $lines += "$(if ($Plan -eq 'page') { 'page remplacée à chaud' } else { 'rien à remplacer' }) le $(Get-Date -Format s) (serveur démarré sur $($Running.Substring(0, 10)))"
    Set-Content (Join-Path $RunDir 'DEPLOYED.txt') $lines
}

<# $Head est-il un ANCÊTRE strict du commit en service ? (déployer depuis un clone en retard = revenir en arrière) #>
function Test-BehindRunning([string]$Repo, [string]$Head, [string]$Running) {
    if (-not $Running -or $Running -eq $Head) { return $false }
    git -C $Repo merge-base --is-ancestor $Head $Running 2>$null
    return -not $LASTEXITCODE
}

# ── Un seul déploiement à la fois, et une trace de chacun ──
# Plusieurs sessions déploient depuis le même poste : deux déploiements simultanés se marchent dessus (même dossier
# de préparation, l'un arrête le serveur que l'autre vient de lancer…). Verrou = mutex Windows nommé, par port : il
# est rendu à la sortie du process, même tué — pas de fichier de verrou orphelin à nettoyer. Réentrant dans le même
# process (Deploy.ps1 appelle Install-NodeWatchdog.ps1, qui le prend aussi).

<# Ligne du journal des relances du watchdog (%TEMP%\sessions-desk-node-watchdog.log) : les déploiements y sont
   tracés à côté des relances, qu'on distingue enfin des pannes. #>
function Write-DeployLog([int]$Port, [string]$Message) {
    try { Add-Content (Join-Path $env:TEMP 'sessions-desk-node-watchdog.log') "$(Get-Date -Format s) [$Port] déploiement : $Message" } catch { }
}

# Faut-il renoncer avant de couper ? Oui quand la préparation a dépassé la limite alors qu'un serveur est en service :
# un poste saturé rendrait aussi le démarrage du nouveau serveur interminable. Jamais sous -Force, ni sans serveur à
# protéger, ni limite à 0. Pure.
function Test-PrepareTooSlow([double]$Seconds, [int]$LimitSeconds, [bool]$Force, [bool]$Serving) {
    return $Serving -and -not $Force -and $LimitSeconds -gt 0 -and $Seconds -gt $LimitSeconds
}

# Faut-il lancer « tailscale serve --bg <port du relais> » après l'installation du serveur de production ? Seulement
# quand le poste est connecté au tailnet et que RIEN n'y est servi sous son nom : une configuration existante, même
# vers un autre port, n'est jamais modifiée (elle est signalée). Reçoit les sorties de `tailscale status --json` et
# `tailscale serve status --json`. Pure. Action : serve | none ; Warn : à signaler à l'écran.
function Get-ServeDecision([string]$StatusJson, [string]$ServeJson, [int]$RelayPort) {
    $no = { param([string]$why, [bool]$warn = $false) [pscustomobject]@{ Action = 'none'; Why = $why; Warn = $warn } }
    try { $st = $StatusJson | ConvertFrom-Json -AsHashtable } catch { $st = $null }
    $dns = if ($st -is [hashtable] -and $st.Self -is [hashtable]) { "$($st.Self.DNSName)".TrimEnd('.').ToLowerInvariant() } else { '' }
    if (-not $dns -or $st.BackendState -ne 'Running') { return & $no 'poste non connecté au tailnet' }
    # Aucune configuration : selon la version, tailscale écrit « {} » ou « null ». Sortie vide = commande en échec.
    try { $sv = if ("$ServeJson".Trim() -eq 'null') { @{} } else { $ServeJson | ConvertFrom-Json -AsHashtable } } catch { $sv = $null }
    if ($sv -isnot [hashtable]) { return & $no 'tailscale serve status illisible : rien modifié' $true }
    $web = if ($sv.Web -is [hashtable]) { $sv.Web } else { @{} }
    foreach ($k in $web.Keys) {
        if (($k -replace ':443$', '').ToLowerInvariant() -ne $dns) { continue }
        $h = $web[$k].Handlers; $proxy = if ($h -is [hashtable] -and $h['/'] -is [hashtable]) { "$($h['/'].Proxy)" } else { '' }
        if ($proxy -match '^(?:https?://)?(?:localhost|127\.0\.0\.1|\[::1\])?:?([0-9]+)/?$' -and [int]$Matches[1] -eq $RelayPort) { return & $no "tailscale serve renvoie déjà vers le port du relais ($RelayPort)" }
        return & $no "tailscale serve sert déjà ce poste vers autre chose que le port du relais ($RelayPort) : $(if ($proxy) { $proxy } else { 'pas de renvoi à la racine' }) — non modifié ; pour l'accès distant : tailscale serve --bg $RelayPort" $true
    }
    return [pscustomobject]@{ Action = 'serve'; Why = "rien n'est servi pour $dns"; Warn = $false }
}

# La tâche planifiée en place est-elle celle qu'Install-NodeWatchdog.ps1 poserait ? Compare TOUT ce qu'il pose : action,
# compte, déclencheurs (ouverture de session + toutes les 2 min) et réglages. Au moindre écart : $false, et la tâche
# est reposée — une tâche périmée laissée en place lancerait un serveur avec d'anciens chemins. Pure : reçoit la tâche.
function Test-SameWatchdogTask($Task, [string]$Execute, [string]$Arguments, [string]$User) {
    if (-not $Task) { return $false }
    $a = @($Task.Actions); $t = @($Task.Triggers); $p = $Task.Principal; $s = $Task.Settings
    if ($a.Count -ne 1 -or "$($a[0].Execute)" -ne $Execute -or "$($a[0].Arguments)" -cne $Arguments) { return $false }
    $leaf = { param([string]$u) ($u -split '\\')[-1] }   # le planificateur rend le compte sans son domaine
    if (-not $p -or (& $leaf "$($p.UserId)") -ne (& $leaf $User) -or "$($p.LogonType)" -ne 'Interactive' -or "$($p.RunLevel)" -ne 'Limited') { return $false }
    if ($t.Count -ne 2) { return $false }
    if (@($t | Where-Object { "$($_.Repetition.Interval)" -eq 'PT2M' }).Count -ne 1) { return $false }
    if (@($t | Where-Object { -not "$($_.Repetition.Interval)" -and (& $leaf "$($_.UserId)") -eq (& $leaf $User) }).Count -ne 1) { return $false }
    if (-not $s -or "$($s.MultipleInstances)" -ne 'IgnoreNew' -or "$($s.ExecutionTimeLimit)" -ne 'PT1M') { return $false }
    if ($s.DisallowStartIfOnBatteries -or $s.StopIfGoingOnBatteries -or -not $s.StartWhenAvailable) { return $false }
    return $true
}

<# Prend le verrou de déploiement du port ; attend (au plus $TimeoutSec) qu'un autre déploiement finisse. #>
function Enter-DeployLock([int]$Port, [string]$What, [int]$TimeoutSec = 600) {
    $m = [Threading.Mutex]::new($false, "Local\sessions-desk-deploy-$Port")
    $info = Join-Path $env:TEMP "sessions-desk-deploy-$Port.lock.txt"
    $take = { param([int]$ms) try { $m.WaitOne($ms) } catch [Threading.AbandonedMutexException] { $true } }   # abandonné = détenteur mort : il est à nous
    if (-not (& $take 0)) {
        $who = if (Test-Path $info) { "$(Get-Content $info -Raw)".Trim() } else { 'détenteur inconnu' }
        Write-Host "un autre déploiement est en cours ($who) : attente de sa fin…" -ForegroundColor Yellow
        $t0 = Get-Date
        if (-not (& $take ($TimeoutSec * 1000))) { $m.Dispose(); throw "un autre déploiement tient toujours le verrou après $TimeoutSec s ($who)" }
        Write-DeployLog $Port "attendu $([int]((Get-Date) - $t0).TotalSeconds) s la fin d'un autre déploiement ($who)"
    }
    try { Set-Content $info "pid $PID, $What, depuis $(Get-Date -Format s)" } catch { }
    return $m
}

function Exit-DeployLock($Lock) {
    if (-not $Lock) { return }
    try { $Lock.ReleaseMutex() } catch { }
    $Lock.Dispose()
}

# ── Skill « sessions-desk » (la commande `sd` des sessions) : suivie quand elle est DÉJÀ installée ──
# Elle se pose à la main (npm run install-skill) et n'est jamais posée d'office : sans son SKILL.md dans le dossier,
# rien n'est fait. Installée, ses deux fichiers sont recopiés depuis le clone par le même script, qui n'écrit que ce
# qui diffère. Rend 'absent', 'same', 'updated', ou 'failed : <raison>' — jamais d'exception : un échec ici ne doit
# pas retenir un déploiement.
function Update-InstalledSkill([string]$Repo, [string]$NodeExe, [string]$SkillDir = (Join-Path $env:USERPROFILE '.claude\skills\sessions-desk')) {
    if (-not (Test-Path -LiteralPath (Join-Path $SkillDir 'SKILL.md'))) { return 'absent' }
    try {
        $out = & $NodeExe (Join-Path $Repo 'server\scripts\install-skill.ts') --dir $SkillDir 2>&1
        if ($LASTEXITCODE) { return "failed : $((@($out) | ForEach-Object { "$_".Trim() } | Where-Object { $_ } | Select-Object -Last 1))" }
        # « skill « sessions-desk » installée dans … » (écrit) ou « skill déjà à jour dans … » : lu sans accent ni
        # guillemet, que la console peut abîmer, et sans se fier au chemin du dossier.
        if ((@($out) | ForEach-Object { "$_" }) -match '^skill \S+ sessions-desk \S+ install') { return 'updated' }
        return 'same'
    } catch { return "failed : $($_.Exception.Message)" }
}

# ── Mise à jour automatique (Auto-Update.ps1) : décisions pures ──

<# Contrôles d'un commit (check-runs de l'API GitHub) → 'ok' (tous terminés et verts), 'pending', 'failed', ou
   'unknown' (aucun contrôle connu : on ne déploie pas un commit dont on ne sait rien). #>
function Get-ChecksVerdict($Runs) {
    $list = @($Runs | Where-Object { $_ })
    if (-not $list.Count) { return 'unknown' }
    if ($list | Where-Object { "$($_.status)" -ne 'completed' }) { return 'pending' }
    if ($list | Where-Object { "$($_.conclusion)" -notin @('success', 'skipped', 'neutral') }) { return 'failed' }
    return 'ok'
}

<# Faut-il retenir une mise à jour automatique qui REDÉMARRE le serveur ? Chaque redémarrage vide les caches du
   serveur : la page reste lente quelques minutes. Avec plusieurs pull requests mergées dans l'heure, le poste
   redémarrait à chacune. $MinMinutes (0 : jamais retenu) est l'écart minimal entre deux redémarrages ; $Started est
   l'heure de démarrage du serveur en service ($null : aucun serveur, rien à retenir). Une mise à jour qui ne
   redémarre pas (page seule, rien pour la copie) n'est jamais retenue. Rend $null, ou la raison de l'attente. #>
function Get-RestartHold([string]$Plan, $Started, [int]$MinMinutes, [datetime]$Now) {
    if ($Plan -ne 'restart' -or $MinMinutes -le 0 -or -not $Started) { return $null }
    $age = ($Now - [datetime]$Started).TotalMinutes
    if ($age -lt 0 -or $age -ge $MinMinutes) { return $null }
    return "le serveur a démarré il y a $([math]::Floor($age)) min : pas de redémarrage avant $(([datetime]$Started).AddMinutes($MinMinutes).ToString('HH:mm')) (-RestartEveryMinutes $MinMinutes)"
}

<# Que fait une passe ? Action 'none' (à jour), 'update', 'wait' (réessayer à la passe suivante) ou 'refuse' (le poste
   n'est pas dans un état où l'on met à jour seul), avec sa raison. $Remote : le commit visé (deploy/green, ou main sans
   elle) ; $Deployed : commit en service ($null : inconnu) ; $DeployedOnMain : ce commit est-il un ancêtre de main ?
   $DeployedAheadOfTarget : le commit en service descend du commit visé (posé à la main depuis un main plus récent que la
   dernière version verte) — on ne revient jamais en arrière. $CloneAheadOfTarget : le clone est déjà plus loin que le
   commit visé (git pull) — Deploy.ps1 déploierait ce commit pas encore vérifié : on attend que la version verte le
   rattrape. #>
function Get-UpdateDecision([string]$Branch, [bool]$Dirty, [int]$Ahead, [string]$Remote, [string]$Deployed, [bool]$DeployedOnMain, [string]$Checks, [bool]$DeployedAheadOfTarget = $false, [bool]$CloneAheadOfTarget = $false) {
    $r = { param($a, $w) [pscustomobject]@{ Action = $a; Why = $w } }
    if ($Deployed -and $Deployed -eq $Remote) { return & $r 'none' 'déjà sur la dernière version' }
    if ($Branch -ne 'main') { return & $r 'refuse' "clone sur la branche « $Branch », pas main" }
    if ($Dirty) { return & $r 'refuse' 'modifications non commitées dans le clone' }
    if ($Ahead -gt 0) { return & $r 'refuse' "$Ahead commit(s) local(aux) absents de main" }
    if ($Deployed -and -not $DeployedOnMain) { return & $r 'refuse' "la version en service ($($Deployed.Substring(0, 10))) ne vient pas de main : posée à la main, jamais écrasée" }
    $to = $Remote.Substring(0, [math]::Min(10, $Remote.Length))
    if ($Deployed -and $DeployedAheadOfTarget) { return & $r 'none' "la version en service ($($Deployed.Substring(0, 10))) est plus récente que la dernière version verte ($to)" }
    if ($CloneAheadOfTarget) { return & $r 'wait' "clone plus loin que la dernière version verte ($to) : attente de ses contrôles" }
    switch ($Checks) {
        'ok' { return & $r 'update' "main est passé à $to, contrôles verts" }
        'pending' { return & $r 'wait' "contrôles de $to encore en cours" }
        'failed' { return & $r 'wait' "contrôles de $to en échec : main n'est pas déployé" }
        default { return & $r 'wait' "contrôles de $to illisibles (réseau, quota de l'API, ou aucun contrôle)" }
    }
}

# ── Dossiers suivis en plus du serveur (réglage autoUpdate.repos de config.json) ──
# Des clones que la passe d'Auto-Update.ps1 tient à jour sur leur `main` : skills, règles, scripts chargés en direct
# par les sessions. Aucun contrôle n'est lu : ce qui arrive sur `main` est pris tel quel (réglage protégé).

<# Les dossiers de config.json : `~` et les variables %X% développés ; un chemin relatif est ignoré (il dépendrait du
   dossier de la tâche planifiée). Fichier absent, illisible ou sans réglage : aucun. #>
function Get-ExtraRepos([string]$ConfigFile) {
    if (-not (Test-Path -LiteralPath $ConfigFile)) { return @() }
    try { $c = Get-Content -LiteralPath $ConfigFile -Raw | ConvertFrom-Json -AsHashtable } catch { return @() }
    $list = if ($c -is [hashtable] -and $c.autoUpdate -is [hashtable]) { @($c.autoUpdate.repos) } else { @() }
    return @($list | Where-Object { $_ -is [string] -and $_.Trim() } | ForEach-Object {
        $p = [Environment]::ExpandEnvironmentVariables($_.Trim())
        if ($p -match '^~([\\/]|$)') { $p = $env:USERPROFILE + $p.Substring(1) }
        if ([IO.Path]::IsPathRooted($p)) { [IO.Path]::GetFullPath($p) }
    } | Select-Object -Unique)
}

<# Que faire d'un dossier suivi ? 'none' (à jour), 'update' (avance rapide possible) ou 'refuse' (pas sur main, ou des
   commits locaux absents de main : jamais touché). Des fichiers modifiés n'empêchent rien : git refuse lui-même une
   avance qui écraserait l'un d'eux. Pure. #>
function Get-RepoSyncDecision([string]$Branch, [int]$Ahead, [int]$Behind) {
    $r = { param($a, $w) [pscustomobject]@{ Action = $a; Why = $w } }
    if ($Branch -ne 'main') { return & $r 'refuse' "sur « $Branch », pas main" }
    if ($Ahead -gt 0) { return & $r 'refuse' "$Ahead commit(s) local(aux) absents de main" }
    if ($Behind -le 0) { return & $r 'none' 'à jour' }
    return & $r 'update' "$Behind commit(s) à prendre"
}

<# Une passe sur un dossier suivi : fetch de main, décision, avance rapide. Ne lève jamais : rend
   { Path; Action; Why }, Action parmi none, update (avec -DryRun), updated, refuse, wait (réseau), failed. #>
function Sync-ExtraRepo([string]$Path, [switch]$DryRun) {
    $r = { param($a, $w) [pscustomobject]@{ Path = $Path; Action = $a; Why = $w } }
    $said = { param($o) $s = ((@($o) | ForEach-Object { "$_".Trim() } | Where-Object { $_ }) -join ' | '); if ($s.Length -gt 300) { $s.Substring(0, 300) + '…' } else { $s } }
    try {
        if (-not (Test-Path -LiteralPath $Path -PathType Container)) { return & $r 'refuse' 'dossier introuvable' }
        $top = git -C $Path rev-parse --show-toplevel 2>$null
        if ($LASTEXITCODE -or -not $top) { return & $r 'refuse' "pas un dépôt git" }
        $branch = "$(git -C $Path rev-parse --abbrev-ref HEAD 2>$null)".Trim()
        $out = git -C $Path fetch -q origin '+refs/heads/main:refs/remotes/origin/main' 2>&1
        if ($LASTEXITCODE) { $s = & $said $out; return & $r 'wait' "git fetch en échec$(if ($s) { " : $s" } else { ' (réseau ?)' })" }
        $ahead = [int]"$(git -C $Path rev-list --count origin/main..HEAD 2>$null)"
        $behind = [int]"$(git -C $Path rev-list --count HEAD..origin/main 2>$null)"
        $d = Get-RepoSyncDecision $branch $ahead $behind
        if ($d.Action -ne 'update' -or $DryRun) { return & $r $d.Action $d.Why }
        $to = "$(git -C $Path rev-parse --short=10 origin/main)".Trim()
        $out = git -C $Path merge -q --ff-only origin/main 2>&1
        if ($LASTEXITCODE) { return & $r 'failed' "git merge --ff-only refusé vers $to : $(& $said $out)" }
        return & $r 'updated' "$to ($behind commit(s))"
    } catch { return & $r 'failed' $_.Exception.Message }
}
