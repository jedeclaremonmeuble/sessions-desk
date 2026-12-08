<#
.SYNOPSIS
  Mise à jour automatique du poste : quand `main` a avancé et que ses contrôles sont verts, le clone est avancé et
  Deploy.ps1 relancé. Sans option : une passe. -Install pose la tâche planifiée qui la lance, -Uninstall la retire.

.DESCRIPTION
  Le serveur du poste tourne sur une COPIE d'un commit et ne suit pas `main` tout seul. Avec plusieurs postes, les
  mettre à jour à la main un par un ne tient pas : cette passe le fait, prudemment.

  Une passe :
    1. `git fetch` de `main` et de `deploy/green`. La cible est `deploy/green` : la CI (job « green » du workflow
       tests) l'avance jusqu'au dernier commit de `main` dont tous les contrôles sont verts. Sans cette branche (dépôt
       sans le job), la cible est `main`. Si le commit en service est déjà la cible : rien ;
    2. refuse — sans rien toucher — si le clone n'est pas sur `main`, s'il a des modifications ou des commits locaux,
       ou si ce qui est en service n'est PAS un ancêtre de `main` (une version posée à la main depuis une autre
       branche n'est jamais écrasée). Ne revient jamais en arrière : une version en service plus récente que la cible
       reste. Attend si le clone est déjà plus loin que la cible (git pull d'un `main` pas encore vérifié) ;
    3. sans `deploy/green` seulement : lit les contrôles du commit sur GitHub (API publique, sans jeton) — tant
       qu'ils ne sont pas TOUS terminés et verts, la passe attend la suivante. Un `main` rouge n'est jamais déployé ;
    4. avance le clone jusqu'à la cible (`git merge --ff-only`) et lance Deploy.ps1 — qui garde ses propres
       garde-fous : un seul déploiement à la fois, page remplacée à chaud si elle seule a changé, arrêt propre du
       serveur sinon, retour à la copie précédente si la nouvelle ne démarre pas.

  Fréquence (-EveryMinutes, à -Install) : par défaut 5 min si `deploy/green` existe (un git fetch par passe, aucun
  quota), 60 sinon (l'API GitHub sans jeton : 60 appels par heure et par adresse IP, partagés par les postes d'un
  même réseau). Minimum 2, et 15 sans `deploy/green`.

  -RestartEveryMinutes N (à -Install, 0 par défaut : sans effet) : une mise à jour qui redémarre le serveur attend
  que celui-ci tourne depuis N minutes au moins. Chaque redémarrage vide les caches du serveur et la page reste lente
  quelques minutes ; plusieurs pull requests mergées dans l'heure donnent alors un seul redémarrage, avec la dernière
  version verte. Une mise à jour de la page seule passe tout de suite, sauf si elle arrive avec un changement du
  serveur retenu. Deploy.ps1 lancé à la main n'attend jamais.

  Sur un poste où Deploy.ps1 n'a jamais posé l'étiqueteur ni le surveillant Teams (serveur installé seul), la passe
  ne les pose pas non plus : Deploy.ps1 -ServerOnly.

  Dossiers suivis (réglage `autoUpdate.repos` de config.json, protégé) : avant tout le reste, chaque passe avance
  aussi ces clones sur leur `main` (git fetch puis merge --ff-only), sans lire aucun contrôle. Un dossier qui n'est
  pas sur main ou qui a des commits locaux n'est jamais touché ; git refuse lui-même une avance qui écraserait un
  fichier modifié. Une ligne par dossier dans %LOCALAPPDATA%\sessions-desk\auto-update-repos.txt.

  À savoir avant de l'allumer : le poste exécutera, sans relecture, ce qui arrive sur `main`. À réserver à un dépôt
  où toi seul peux pousser sur `main`.

  Dernière décision : %LOCALAPPDATA%\sessions-desk\auto-update.txt. Mises à jour et refus (une fois par raison) :
  %TEMP%\sessions-desk-node-watchdog.log, à côté des déploiements.

.EXAMPLE
  pwsh -NoProfile -File server/watchdog/Auto-Update.ps1 -Install            # 5 min avec deploy/green, 60 sans
  pwsh -NoProfile -File server/watchdog/Auto-Update.ps1 -Install -RestartEveryMinutes 30   # un redémarrage par demi-heure au plus
  pwsh -NoProfile -File server/watchdog/Auto-Update.ps1 -DryRun             # dit ce qu'une passe ferait
  pwsh -NoProfile -File server/watchdog/Auto-Update.ps1 -Uninstall
#>
param([switch]$Install, [switch]$Uninstall, [int]$EveryMinutes = 0, [switch]$DryRun, [int]$RestartEveryMinutes = 0)
$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'Deploy-Plan.ps1')

$taskName = 'sessions-desk - mise à jour automatique'
$repo = Split-Path (Split-Path $PSScriptRoot -Parent) -Parent
$runDir = Join-Path $env:LOCALAPPDATA 'sessions-desk\node-8765'
$stateFile = Join-Path $env:LOCALAPPDATA 'sessions-desk\auto-update.txt'
# Branche que la CI avance jusqu'au dernier commit de main dont tous les contrôles sont verts (job « green » de
# .github/workflows/tests.yml). Présente : elle est la cible, lue par simple git fetch, sans l'API GitHub ni son quota
# — la passe peut tourner toutes les quelques minutes. Absente : main, contrôles lus par l'API (60 appels par heure et
# par adresse IP sans jeton), une passe par heure par défaut.
$greenRef = 'deploy/green'
function Update-GreenRef {
    git -C $repo fetch -q origin "+refs/heads/$($greenRef):refs/remotes/origin/$greenRef" 2>$null
    return -not $LASTEXITCODE
}

if ($Uninstall) {
    if (Get-ScheduledTask -TaskName $taskName -ErrorAction SilentlyContinue) { Unregister-ScheduledTask -TaskName $taskName -Confirm:$false; Write-Host "tâche retirée : $taskName" }
    else { Write-Host "aucune tâche « $taskName »" }
    return
}
if ($Install) {
    $hasGreen = Update-GreenRef
    if (-not $EveryMinutes) { $EveryMinutes = if ($hasGreen) { 5 } else { 60 } }
    if ($EveryMinutes -lt 2) { throw '-EveryMinutes : 2 au moins.' }
    if ($RestartEveryMinutes -lt 0 -or $RestartEveryMinutes -gt 1440) { throw '-RestartEveryMinutes : de 0 (sans effet) à 1440.' }
    if (-not $hasGreen -and $EveryMinutes -lt 15) { throw "-EveryMinutes : 15 au moins tant que la branche $greenRef n'existe pas (API GitHub sans jeton : 60 appels par heure)." }
    . (Join-Path $PSScriptRoot 'Resolve-StablePwsh.ps1')
    $pwsh = Resolve-StablePwsh -Path (Get-Process -Id $PID).Path
    # conhost --headless : aucune fenêtre ne s'ouvre à chaque passe.
    $act = New-ScheduledTaskAction -Execute 'conhost.exe' -Argument "--headless `"$pwsh`" -NoProfile -ExecutionPolicy Bypass -File `"$PSCommandPath`"$(if ($RestartEveryMinutes) { " -RestartEveryMinutes $RestartEveryMinutes" })" -WorkingDirectory $repo
    $trg = New-ScheduledTaskTrigger -Once -At (Get-Date).AddMinutes(5) -RepetitionInterval (New-TimeSpan -Minutes $EveryMinutes)
    $set = New-ScheduledTaskSettingsSet -MultipleInstances IgnoreNew -ExecutionTimeLimit (New-TimeSpan -Minutes 30) -StartWhenAvailable -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries
    $null = Register-ScheduledTask -TaskName $taskName -Action $act -Trigger $trg -Settings $set -Force `
        -Description "Met à jour le serveur sessions-desk de ce poste quand main a avancé et que ses contrôles sont verts (clone : $repo)"
    Write-Host "Tâche « $taskName » posée : toutes les $EveryMinutes min, depuis $repo$(if ($RestartEveryMinutes) { ", un redémarrage du serveur toutes les $RestartEveryMinutes min au plus" })." -ForegroundColor Green
    Write-Host "Dernière décision : $stateFile"
    return
}

# ── Une passe ──
function Save-Decision([string]$Action, [string]$Why) {
    $line = "$Action : $Why"
    $last = if (Test-Path $stateFile) { @(Get-Content $stateFile -TotalCount 2)[1] } else { $null }
    try { $null = New-Item -ItemType Directory -Force (Split-Path $stateFile -Parent); Set-Content $stateFile @((Get-Date -Format s), $line) -Encoding utf8 } catch { }
    # Le journal ne répète pas la même raison à chaque passe.
    if ($Action -ne 'none' -and $line -ne $last) { Write-DeployLog 8765 "mise à jour automatique — $line" }
    Write-Host $line
}

# Dossiers suivis en plus du serveur (autoUpdate.repos de config.json), avant lui et quoi qu'il décide : une ligne par
# dossier dans auto-update-repos.txt, et au journal ce qui change (une mise à jour, un refus nouveau).
function Update-ExtraRepos {
    $reposFile = Join-Path (Split-Path $stateFile -Parent) 'auto-update-repos.txt'
    try {
        $paths = Get-ExtraRepos (Join-Path $env:USERPROFILE '.claude\sessions-desk\config.json')
        if (-not $paths.Count) { Remove-Item $reposFile -ErrorAction SilentlyContinue; return }
        $before = if (Test-Path $reposFile) { @(Get-Content $reposFile | Select-Object -Skip 1) } else { @() }
        $lines = foreach ($p in $paths) {
            $res = Sync-ExtraRepo $p -DryRun:$DryRun
            $line = "$($res.Path) — $($res.Action) : $($res.Why)"
            if ($res.Action -ne 'none' -and $before -notcontains $line -and -not $DryRun) { Write-DeployLog 8765 "mise à jour automatique — $line" }
            Write-Host $line
            $line
        }
        if (-not $DryRun) { $null = New-Item -ItemType Directory -Force (Split-Path $reposFile -Parent); Set-Content $reposFile @((Get-Date -Format s), $lines) -Encoding utf8 }
    } catch { Write-DeployLog 8765 "mise à jour automatique — dossiers suivis : $($_.Exception.Message)" }
}

Update-ExtraRepos

$top = git -C $repo rev-parse --show-toplevel 2>$null
if ($LASTEXITCODE -or -not $top) { throw "Auto-Update.ps1 se lance depuis un clone du dépôt, pas depuis $PSScriptRoot." }
# Ce que git a dit de l'échec est gardé : « réseau ? » seul ne distingue pas une coupure d'un refus d'identifiants ou
# d'un assistant d'identifiants introuvable depuis la tâche planifiée, et la passe échouerait alors sans fin, sans raison lisible.
$fetchOut = git -C $repo fetch -q origin main 2>&1
if ($LASTEXITCODE) {
    $said = ((@($fetchOut) | ForEach-Object { "$_".Trim() } | Where-Object { $_ }) -join ' | ')
    if ($said.Length -gt 300) { $said = $said.Substring(0, 300) + '…' }
    Save-Decision 'wait' "git fetch en échec$(if ($said) { " : $said" } else { ' (réseau ?)' })"; return
}
$main = (git -C $repo rev-parse origin/main).Trim()
$hasGreen = Update-GreenRef
# La cible : la dernière version verte (deploy/green), ou main sans elle.
$remote = if ($hasGreen) { (git -C $repo rev-parse "origin/$greenRef").Trim() } else { $main }
$deployed = Get-DeployedCommit $runDir
$branch = (git -C $repo rev-parse --abbrev-ref HEAD).Trim()
$dirty = [bool](git -C $repo status --porcelain)
$ahead = [int](git -C $repo rev-list --count origin/main..HEAD)
$head = (git -C $repo rev-parse HEAD).Trim()
function Test-Ancestor([string]$Old, [string]$New) { git -C $repo merge-base --is-ancestor $Old $New 2>$null; return -not $LASTEXITCODE }
$onMain = $true; $deployedAhead = $false
if ($deployed -and $deployed -ne $remote) {
    $onMain = ($deployed -eq $main) -or (Test-Ancestor $deployed $main)
    $deployedAhead = Test-Ancestor $remote $deployed
}
$cloneAhead = ($head -ne $remote) -and (Test-Ancestor $remote $head)

# Contrôles : deploy/green n'avance que sur des contrôles tous verts. Sans elle, lus par l'API, seulement s'il y a
# quelque chose à déployer.
$checks = if ($hasGreen) { 'ok' } else { 'unknown' }
if (-not $hasGreen -and $deployed -ne $remote) {
    $url = "$(git -C $repo remote get-url origin)"
    if ($url -match 'github\.com[:/]([^/]+)/([^/]+?)(?:\.git)?/?$') {
        try {
            $r = Invoke-RestMethod "https://api.github.com/repos/$($Matches[1])/$($Matches[2])/commits/$remote/check-runs?per_page=100" -TimeoutSec 20 `
                -Headers @{ 'User-Agent' = 'sessions-desk-auto-update'; Accept = 'application/vnd.github+json' }
            $checks = Get-ChecksVerdict @($r.check_runs)
        } catch { $checks = 'unknown' }
    }
}

$d = Get-UpdateDecision -Branch $branch -Dirty $dirty -Ahead $ahead -Remote $remote -Deployed $deployed -DeployedOnMain $onMain -Checks $checks -DeployedAheadOfTarget $deployedAhead -CloneAheadOfTarget $cloneAhead
if ($d.Action -ne 'update') { Save-Decision $d.Action $d.Why; return }
# Mise à jour qui redémarre le serveur : retenue tant qu'il n'a pas tourné -RestartEveryMinutes (Get-RestartHold).
if ($RestartEveryMinutes -gt 0 -and $deployed) {
    $changed = @(git -C $repo diff --name-only $deployed $remote 2>$null)
    if (-not $LASTEXITCODE) {
        $started = $null
        try {
            $srv = [int]"$(Get-Content (Join-Path $env:TEMP 'sessions-desk-node-8765.pid') -Raw -ErrorAction Stop)".Trim()
            $p = Get-CimInstance Win32_Process -Filter "ProcessId=$srv" -ErrorAction Stop
            if ($p -and $p.Name -eq 'node.exe' -and $p.CommandLine -match 'server[\\/]src[\\/]main\.ts') { $started = $p.CreationDate }
        } catch { }
        $hold = Get-RestartHold (Get-DeployPlan $changed) $started $RestartEveryMinutes (Get-Date)
        if ($hold) { Save-Decision 'wait' "$($remote.Substring(0, 10)) attend : $hold"; return }
    }
}
if ($DryRun) { Write-Host "update : $($d.Why) (à blanc : rien n'est fait)"; return }

$short = $remote.Substring(0, 10)
try {
    # Le clone avance jusqu'à la cible, pas plus loin : Deploy.ps1 déploie le commit du clone.
    git -C $repo merge -q --ff-only $remote
    if (-not $LASTEXITCODE -and (git -C $repo rev-parse HEAD).Trim() -ne $remote) { throw "le clone n'est pas sur $short après git merge" }
    if ($LASTEXITCODE) { throw 'git merge --ff-only en échec' }
    # Deploy.ps1 du commit qu'on vient de prendre, dans un process neuf. Sans les compagnons s'ils n'ont jamais été posés ici.
    $companions = Test-Path (Join-Path $env:USERPROFILE '.claude\scripts\DEPLOYED.txt')
    $args2 = @('-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', (Join-Path $PSScriptRoot 'Deploy.ps1')); if (-not $companions) { $args2 += '-ServerOnly' }
    $out = & (Get-Process -Id $PID).Path @args2 2>&1
    if ($LASTEXITCODE) { throw "Deploy.ps1 en échec : $(@($out | ForEach-Object { "$_" } | Where-Object { $_.Trim() } | Select-Object -Last 2) -join ' / ')" }
    Save-Decision 'updated' "$short en service ($($d.Why))"
} catch {
    Save-Decision 'failed' "$short : $($_.Exception.Message)"
    exit 1
}
