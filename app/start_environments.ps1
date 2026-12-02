[CmdletBinding()]
param(
    [Parameter(Mandatory = $true)]
    [string]$Proxy,

    [ValidateSet('auto', 'http', 'socks5')]
    [string]$ProxyType = 'auto',

    [ValidateRange(1, 20)]
    [int]$Count = 1,

    [string]$ProfilesRoot = "",

    [string]$ChromePath = "",

    [switch]$NativeResolution,

    [switch]$PreserveSession,

    [switch]$EnableGraphicsIsolation,

    [string]$ReportedVersion = '',

    [string]$UserAgentOverride = '',

    [string]$StartUrl = '',

    [ValidateRange(1024, 65535)]
    [int]$DebugPort = 0,

    [ValidateSet('real', 'backend', 'random', 'amd', 'intel', 'nvidia')]
    [string]$GraphicsVendor = 'real',

    [ValidateSet('auto', 'uhd620', 'uhd630', 'uhd730', 'uhd770', 'irisxe', 'gtx1050', 'gtx1050ti', 'gtx1650', 'gtx1660', 'rtx2060', 'rtx3050', 'rtx3060', 'rtx3070', 'rtx4060', 'rtx4070', 'rtx4080', 'rx580', 'rx5600xt', 'rx5700xt', 'rx6600', 'rx6700xt', 'rx6800xt', 'rx7600', 'rx7800xt')]
    [string]$GraphicsModel = 'auto',

    [ValidateSet('d3d11')]
    [string]$AngleBackend = 'd3d11',

    [ValidateRange(0, 64)]
    [int]$CpuThreads = 0,

    [ValidateSet(0, 1, 2, 4, 8, 16, 32)]
    [int]$MemoryGB = 0,

    [string]$LocaleOverride = '',

    [string]$TimezoneOverride = '',

    [ValidateSet('auto', 'renderer-noise', 'off')]
    [string]$CanvasMode = 'auto',

    [ValidateSet('auto', 'on', 'off')]
    [string]$AudioIsolation = 'auto',

    [ValidateSet('proxy_only', 'disable', 'default')]
    [string]$WebRtcMode = 'proxy_only',

    [ValidateSet('auto', 'on', 'off')]
    [string]$PortScanProtection = 'auto',

    [switch]$NoLaunch
)

$ErrorActionPreference = "Stop"
Add-Type -AssemblyName System.Net.Http

function Get-WindowsSystemFont {
    param([string]$Language)
    $parts = $Language.Trim().Replace('_', '-').ToLowerInvariant().Split('-')
    if ($parts[0] -eq 'zh') {
        $script = @($parts | Where-Object { $_ -eq 'hans' -or $_ -eq 'hant' } | Select-Object -First 1)
        $traditional = if ($script.Count) { $script[0] -eq 'hant' } else {
            @($parts | Where-Object { $_ -in @('tw', 'hk', 'mo') }).Count -gt 0
        }
        if ($traditional) { return 'Microsoft JhengHei UI' }
        return 'Microsoft YaHei UI'
    }
    if ($parts[0] -eq 'ja') { return 'Yu Gothic UI' }
    if ($parts[0] -eq 'ko') { return 'Malgun Gothic' }
    return 'Segoe UI'
}

function Parse-ProxySpec {
    param([string]$Spec)

    $parts = $Spec.Split(':', 4)
    if ($parts.Count -ne 4) {
        throw "Proxy must use host:port:username:password format."
    }

    $port = 0
    if (-not [int]::TryParse($parts[1], [ref]$port) -or $port -lt 1 -or $port -gt 65535) {
        throw "Invalid proxy port: $($parts[1])"
    }

    [pscustomobject]@{
        Host = $parts[0]
        Port = $port
        Username = $parts[2]
        Password = $parts[3]
    }
}

function New-SessionUsername {
    param([string]$Username, [int]$SessionId)

    if ($Username -match 'sessid\.\d+') {
        return [regex]::Replace($Username, 'sessid\.\d+', "sessid.$SessionId")
    }
    return $Username
}

function Get-ChromiumBrandVersionLists {
    param([Parameter(Mandatory = $true)][string]$FullVersion)

    $majorText = $FullVersion.Split('.')[0]
    $seed = 0
    if (-not [int]::TryParse($majorText, [ref]$seed) -or $seed -lt 0) {
        throw "Invalid Chromium version: $FullVersion"
    }
    # Keep this byte-for-byte equivalent to Chromium's
    # components/embedder_support/user_agent_utils.cc algorithm.
    $greaseChars = @(' ', '(', ':', '-', '.', '/', ')', ';', '=', '?', '_')
    $greaseVersions = @('8', '99', '24')
    $greaseBrand = 'Not{0}A{1}Brand' -f $greaseChars[$seed % $greaseChars.Count], $greaseChars[($seed + 1) % $greaseChars.Count]
    $greaseVersion = $greaseVersions[$seed % $greaseVersions.Count]
    $order = @(($seed % 2), (($seed + 1) % 2))

    function New-ShuffledBrandList([string]$Version, [string]$Grease) {
        $source = @(
            [ordered]@{ brand = $greaseBrand; version = $Grease },
            [ordered]@{ brand = 'Chromium'; version = $Version }
        )
        $result = New-Object 'object[]' 2
        for ($index = 0; $index -lt $source.Count; $index++) {
            $result[$order[$index]] = $source[$index]
        }
        return $result
    }

    [pscustomobject]@{
        Brands = @(New-ShuffledBrandList $majorText $greaseVersion)
        FullVersionList = @(New-ShuffledBrandList $FullVersion "$greaseVersion.0.0.0")
    }
}

function Get-GeoDirect {
    $windowsTimezone = [System.TimeZoneInfo]::Local.Id
    $timezoneMap = @{
        'China Standard Time' = 'Asia/Shanghai'; 'Tokyo Standard Time' = 'Asia/Tokyo'
        'Pacific Standard Time' = 'America/Los_Angeles'; 'Mountain Standard Time' = 'America/Denver'
        'Central Standard Time' = 'America/Chicago'; 'Eastern Standard Time' = 'America/New_York'
        'GMT Standard Time' = 'Europe/London'; 'W. Europe Standard Time' = 'Europe/Berlin'
    }
    $fallbackTimezone = if ($timezoneMap.ContainsKey($windowsTimezone)) { $timezoneMap[$windowsTimezone] } else { 'UTC' }
    try { $fallbackCountry = ([System.Globalization.RegionInfo]::new((Get-Culture).Name)).TwoLetterISORegionName }
    catch { $fallbackCountry = 'US' }
    return [pscustomobject]@{
        query = ''; countryCode = $fallbackCountry; regionName = ''; city = ''
        timezone = $fallbackTimezone; lat = 0.0; lon = 0.0; ProxyScheme = 'direct'
    }
}

function Get-LocaleForCountry {
    param([string]$CountryCode)

    $map = @{
        US = 'en-US'; GB = 'en-GB'; CA = 'en-CA'; AU = 'en-AU'; NZ = 'en-NZ'
        DE = 'de-DE'; FR = 'fr-FR'; ES = 'es-ES'; IT = 'it-IT'; NL = 'nl-NL'
        PL = 'pl-PL'; PT = 'pt-PT'; BR = 'pt-BR'; JP = 'ja-JP'; KR = 'ko-KR'
        CN = 'zh-CN'; TW = 'zh-TW'; HK = 'zh-HK'; SG = 'en-SG'; IN = 'en-IN'
        MX = 'es-MX'; AR = 'es-AR'; CL = 'es-CL'; CO = 'es-CO'; RU = 'ru-RU'
        NG = 'en-NG'; ZA = 'en-ZA'; KE = 'en-KE'; GH = 'en-GH'; IE = 'en-IE'
        TR = 'tr-TR'; ID = 'id-ID'; TH = 'th-TH'; VN = 'vi-VN'; PH = 'en-PH'
    }
    if ($map.ContainsKey($CountryCode)) { return $map[$CountryCode] }
    return 'en-US'
}

function Get-VoicesForLocale {
    param([string]$Locale, [string]$Seed = '')

    switch ($Locale) {
        'en-US' { $names = @('Microsoft David - English (United States)', 'Microsoft Zira - English (United States)', 'Microsoft Mark - English (United States)') }
        'en-GB' { $names = @('Microsoft George - English (United Kingdom)', 'Microsoft Hazel - English (United Kingdom)', 'Microsoft Susan - English (United Kingdom)') }
        'fr-FR' { $names = @('Microsoft Hortense - French (France)', 'Microsoft Paul - French (France)') }
        'de-DE' { $names = @('Microsoft Katja - German (Germany)', 'Microsoft Stefan - German (Germany)') }
        'es-ES' { $names = @('Microsoft Helena - Spanish (Spain)', 'Microsoft Pablo - Spanish (Spain)') }
        'it-IT' { $names = @('Microsoft Elsa - Italian (Italy)', 'Microsoft Cosimo - Italian (Italy)') }
        'pt-BR' { $names = @('Microsoft Maria - Portuguese (Brazil)', 'Microsoft Daniel - Portuguese (Brazil)') }
        'ja-JP' { $names = @('Microsoft Ayumi - Japanese (Japan)', 'Microsoft Haruka - Japanese (Japan)') }
        'ko-KR' { $names = @('Microsoft Heami - Korean (Korea)') }
        'zh-CN' { $names = @('Microsoft Huihui - Chinese (Simplified, PRC)', 'Microsoft Kangkang - Chinese (Simplified, PRC)') }
        'zh-TW' { $names = @('Microsoft Hanhan - Chinese (Traditional, Taiwan)') }
        'ru-RU' { $names = @('Microsoft Irina - Russian (Russia)', 'Microsoft Pavel - Russian (Russia)') }
        default { $names = @("Microsoft $Locale Voice") }
    }

    # Real Windows installations differ by optional language/voice packages.
    # Pick a stable installed subset and default ordering from the real locale
    # pool so separate profiles do not all expose the host machine's inventory.
    $selectedNames = @($names)
    if ($names.Count -gt 1 -and $Seed -match '^[0-9a-fA-F]{8,}$') {
        $selector = [Convert]::ToUInt32($Seed.Substring(0, 8), 16)
        $start = [int]($selector % $names.Count)
        $take = 1 + [int](($selector -shr 8) % $names.Count)
        $selectedNames = @()
        for ($offset = 0; $offset -lt $take; $offset++) {
            $selectedNames += $names[($start + $offset) % $names.Count]
        }
    }

    $voices = @()
    for ($index = 0; $index -lt $selectedNames.Count; $index++) {
        $voices += [ordered]@{
            name = $selectedNames[$index]
            lang = $Locale
            voiceUri = $selectedNames[$index]
            localService = $true
            default = ($index -eq 0)
        }
    }
    return $voices
}

function New-SeedHex {
    $bytes = [byte[]]::new(8)
    $rng = [System.Security.Cryptography.RandomNumberGenerator]::Create()
    try { $rng.GetBytes($bytes) } finally { $rng.Dispose() }
    return (($bytes | ForEach-Object { $_.ToString('x2') }) -join '')
}

function Get-RandomUInt32 {
    $bytes = [byte[]]::new(4)
    $rng = [System.Security.Cryptography.RandomNumberGenerator]::Create()
    try { $rng.GetBytes($bytes) } finally { $rng.Dispose() }
    return [BitConverter]::ToUInt32($bytes, 0)
}

function Get-CleanDeviceScaleFactors {
    # Use the largest active video mode as the physical panel. Keep only real
    # Windows scale steps that divide both axes to integer CSS screen bounds.
    $display = Get-CimInstance Win32_VideoController |
        Where-Object { $_.CurrentHorizontalResolution -gt 0 -and $_.CurrentVerticalResolution -gt 0 } |
        Sort-Object @{Expression={ [int64]$_.CurrentHorizontalResolution * [int64]$_.CurrentVerticalResolution }; Descending=$true} |
        Select-Object -First 1
    if (-not $display) {
        return @(1.25, 2.0)
    }
    $width = [int]$display.CurrentHorizontalResolution
    $height = [int]$display.CurrentVerticalResolution
    $legal = @(1.25, 1.5, 1.75, 2.0, 2.25, 2.5, 3.0)
    $clean = @($legal | Where-Object {
        $cssWidth = $width / $_
        $cssHeight = $height / $_
        [Math]::Abs($cssWidth - [Math]::Round($cssWidth)) -lt 0.000001 -and
        [Math]::Abs($cssHeight - [Math]::Round($cssHeight)) -lt 0.000001
    })
    if ($clean.Count -eq 0) { return @(1.25) }
    return $clean
}

$proxySpec = if ($Proxy -eq 'none') { $null } else { Parse-ProxySpec $Proxy }
$repoRoot = Split-Path -Parent $PSScriptRoot
$chrome = if ($ChromePath) {
    [System.IO.Path]::GetFullPath($ChromePath)
} else {
    $bundle = Get-Content -Raw -LiteralPath (Join-Path $PSScriptRoot 'electron-ui\bundled-kernel.json') | ConvertFrom-Json
    $installedChrome = Join-Path $repoRoot "data\browser-kernels\$($bundle.id)\chrome.exe"
    if (Test-Path -LiteralPath $installedChrome) {
        $installedChrome
    } else {
        throw 'Kernel not installed. Run node scripts/setup-kernel.cjs from the repository root, or supply -ChromePath.'
    }
}
if (-not (Test-Path -LiteralPath $chrome)) {
    throw "Chromium executable not found: $chrome"
}
if (-not $ProfilesRoot) {
    $ProfilesRoot = Join-Path $repoRoot 'data\profiles\generated'
}
$ProfilesRoot = [System.IO.Path]::GetFullPath($ProfilesRoot)

$productVersion = (Get-Item -LiteralPath $chrome).VersionInfo.ProductVersion
if ($ReportedVersion) {
    if ($ReportedVersion -notmatch '^\d+\.\d+\.\d+\.\d+$') {
        throw 'ReportedVersion must use four numeric components, for example 149.0.0.0.'
    }
    $productVersion = $ReportedVersion
}
if ($productVersion -notmatch '^(\d+\.\d+\.\d+\.\d+)\b') {
    throw "Cannot read the Chromium product version from $chrome"
}
$productVersion = $Matches[1]
$majorVersion = $productVersion.Split('.')[0]
$reducedProductVersion = "$majorVersion.0.0.0"

$gpuProfiles = @(
    [pscustomobject]@{
        Name = 'AMD RX 6600'
        Renderer = 'ANGLE (AMD, AMD Radeon RX 6600 (0x000073FF) Direct3D11 vs_5_0 ps_5_0, D3D11)'
        Architecture = 'rdna-2'
    },
    [pscustomobject]@{
        Name = 'AMD RX 7600'
        Renderer = 'ANGLE (AMD, AMD Radeon RX 7600 (0x00007480) Direct3D11 vs_5_0 ps_5_0, D3D11)'
        Architecture = 'rdna-3'
    }
)
$cpuChoices = @(6, 8, 12, 16)
$memoryChoices = @(4, 8)
$windowsHardwareProfiles = @(
    [pscustomobject]@{ Model='uhd620';   Vendor='intel';  Cpu='Intel Core i5-8250U';   Threads=8;  Memory=8 },
    [pscustomobject]@{ Model='uhd630';   Vendor='intel';  Cpu='Intel Core i5-9400';    Threads=6;  Memory=8 },
    [pscustomobject]@{ Model='uhd730';   Vendor='intel';  Cpu='Intel Core i5-12400';   Threads=12; Memory=8 },
    [pscustomobject]@{ Model='uhd770';   Vendor='intel';  Cpu='Intel Core i7-13700';   Threads=16; Memory=8 },
    [pscustomobject]@{ Model='irisxe';   Vendor='intel';  Cpu='Intel Core i5-1135G7';  Threads=8;  Memory=8 },
    [pscustomobject]@{ Model='gtx1050';   Vendor='nvidia'; Cpu='Intel Core i5-8400';    Threads=6;  Memory=8 },
    [pscustomobject]@{ Model='gtx1650';  Vendor='nvidia'; Cpu='Intel Core i5-10400';   Threads=12; Memory=8 },
    [pscustomobject]@{ Model='gtx1660';  Vendor='nvidia'; Cpu='AMD Ryzen 5 3600';       Threads=12; Memory=8 },
    [pscustomobject]@{ Model='rtx2060';  Vendor='nvidia'; Cpu='Intel Core i7-9700';    Threads=8;  Memory=8 },
    [pscustomobject]@{ Model='rtx3050';  Vendor='nvidia'; Cpu='Intel Core i5-11400';   Threads=12; Memory=16 },
    [pscustomobject]@{ Model='rtx3060';  Vendor='nvidia'; Cpu='AMD Ryzen 5 5600X';      Threads=12; Memory=8 },
    [pscustomobject]@{ Model='rtx3070';  Vendor='nvidia'; Cpu='Intel Core i7-12700';   Threads=16; Memory=8 },
    [pscustomobject]@{ Model='rtx4060';  Vendor='nvidia'; Cpu='Intel Core i5-13400';   Threads=16; Memory=8 },
    [pscustomobject]@{ Model='rtx4070';  Vendor='nvidia'; Cpu='Intel Core i5-13600K';  Threads=20; Memory=16 },
    [pscustomobject]@{ Model='rtx4080';  Vendor='nvidia'; Cpu='Intel Core i7-13700K';  Threads=24; Memory=32 },
    [pscustomobject]@{ Model='rx580';    Vendor='amd';    Cpu='AMD Ryzen 5 2600';       Threads=12; Memory=8 },
    [pscustomobject]@{ Model='rx5600xt'; Vendor='amd';    Cpu='AMD Ryzen 5 3600';       Threads=12; Memory=8 },
    [pscustomobject]@{ Model='rx5700xt'; Vendor='amd';    Cpu='AMD Ryzen 5 3600';       Threads=12; Memory=16 },
    [pscustomobject]@{ Model='rx6600';   Vendor='amd';    Cpu='AMD Ryzen 5 5600';       Threads=12; Memory=8 },
    [pscustomobject]@{ Model='rx6700xt'; Vendor='amd';    Cpu='AMD Ryzen 7 5700X';      Threads=16; Memory=8 },
    [pscustomobject]@{ Model='rx6800xt'; Vendor='amd';    Cpu='AMD Ryzen 7 5800X';      Threads=16; Memory=16 },
    [pscustomobject]@{ Model='rx7600';   Vendor='amd';    Cpu='AMD Ryzen 5 7600';       Threads=12; Memory=8 },
    [pscustomobject]@{ Model='rx7800xt'; Vendor='amd';    Cpu='AMD Ryzen 7 7700X';      Threads=16; Memory=32 }
)
# Automatic selection chooses a complete hardware row. GPU, WebGPU, CPU thread
# count and exposed memory therefore move together instead of forming arbitrary
# combinations. Every entry is Windows/D3D11 coherent and remains available for
# exact model selection as well.
$automaticHardwareProfiles = @($windowsHardwareProfiles)
$validatedGtx1050Renderer = 'ANGLE (NVIDIA, NVIDIA GeForce GTX 1050 (0x00001C81) Direct3D11 vs_5_0 ps_5_0, D3D11)'
$scaleChoices = @(Get-CleanDeviceScaleFactors)
$cleanRectScaleChoices = @(1.25)

$results = @()
# Every environment has one coherent configuration on every site.
for ($i = 0; $i -lt $Count; $i++) {
    $sessionId = 100000 + ((Get-RandomUInt32) % 899999)
    $username = if (-not $proxySpec) { '' } elseif ($PreserveSession) { $proxySpec.Username } else { New-SessionUsername $proxySpec.Username $sessionId }
    $geo = Get-GeoDirect
    if ($proxySpec) {
        $geo.ProxyScheme = if ($ProxyType -eq 'socks5') { 'socks5' } else { 'http' }
    }
    $locale = if ($LocaleOverride) { $LocaleOverride } else { Get-LocaleForCountry $geo.countryCode }
    $seed = New-SeedHex
    $brandVersions = Get-ChromiumBrandVersionLists $productVersion
    $voices = @(Get-VoicesForLocale $locale $seed)
    $selector = [Convert]::ToUInt32($seed.Substring(0, 8), 16)
    # Rotate within a generated batch so adjacent environments do not collide
    # on every visible hardware field even when their random selectors do.
    $gpu = $gpuProfiles[$i % $gpuProfiles.Count]
    $cores = $cpuChoices[$i % $cpuChoices.Count]
    $memory = $memoryChoices[$i % $memoryChoices.Count]
    $selectedHardware = $null
    $requestedGraphicsModel = if ($GraphicsModel -eq 'gtx1050ti') { 'gtx1050' } else { $GraphicsModel }
    if ($requestedGraphicsModel -ne 'auto') {
        $selectedHardware = $windowsHardwareProfiles |
            Where-Object Model -eq $requestedGraphicsModel | Select-Object -First 1
    }
    elseif ($GraphicsVendor -eq 'random') {
        $hardwareCandidates = @($automaticHardwareProfiles)
        if ($CpuThreads -gt 0) {
            $threadMatches = @($hardwareCandidates | Where-Object Threads -eq $CpuThreads)
            if ($threadMatches.Count -gt 0) { $hardwareCandidates = $threadMatches }
        }
        $selectedHardware = $hardwareCandidates[$selector % $hardwareCandidates.Count]
    }
    elseif ($GraphicsVendor -in @('amd', 'intel', 'nvidia')) {
        $vendorHardware = @($windowsHardwareProfiles | Where-Object Vendor -eq $GraphicsVendor)
        if ($CpuThreads -gt 0) {
            $threadMatches = @($vendorHardware | Where-Object Threads -eq $CpuThreads)
            if ($threadMatches.Count -gt 0) { $vendorHardware = $threadMatches }
        }
        $selectedHardware = $vendorHardware[$selector % $vendorHardware.Count]
    }
    if ($selectedHardware) {
        $cores = $selectedHardware.Threads
        $memory = $selectedHardware.Memory
    }
    $scale = if ($NativeResolution) { 1.0 } else { $cleanRectScaleChoices[$selector % $cleanRectScaleChoices.Count] }
    $charging = (($selector -band 1) -eq 0)
    $batteryLevel = [Math]::Round(0.55 + (($selector % 40) / 100.0), 2)

    $profileDir = Join-Path $ProfilesRoot ("env-{0}-{1}" -f (Get-Date -Format 'yyyyMMdd-HHmmss'), $sessionId)
    $userDataDir = Join-Path $profileDir 'profile'
    New-Item -ItemType Directory -Force -Path $userDataDir | Out-Null
    $configPath = Join-Path $profileDir 'config.json'

    $config = [ordered]@{
        version = 1
        userAgent = [ordered]@{
            ua = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/$reducedProductVersion Safari/537.36"
            navigatorPlatform = 'Win32'
            uaCH = [ordered]@{
                platform = 'Windows'; platformVersion = '15.0.0'; architecture = 'x86'; bitness = '64'
                wow64 = $false; mobile = $false; model = ''; fullVersion = $productVersion
                brands = @($brandVersions.Brands)
                fullVersionList = @($brandVersions.FullVersionList)
                formFactors = @('Desktop')
            }
        }
        proxy = if ($proxySpec) {
            [ordered]@{
                enabled = $true; scheme = $geo.ProxyScheme; host = $proxySpec.Host; port = $proxySpec.Port
                username = $username; password = $proxySpec.Password; killSwitch = $true
                probeUrl = 'https://api.ip2location.io/'; probeTimeoutMs = 15000
            }
        } else { [ordered]@{ enabled = $false } }
        timezone = if ($TimezoneOverride) { $TimezoneOverride } else { $geo.timezone }
        locale = @{language=$locale; acceptLanguage="$locale,$($locale.Split('-')[0])"}
        geolocation = @{
            enabled = $true
            latitude = [double]$geo.lat
            longitude = [double]$geo.lon
            accuracy = 40.0
        }
        webrtc = @{mode=$WebRtcMode}
        mediaDevices = @{maskLabels=$true}
        hardwarePrivacy = @{reduceGpuDiagnostics=$true; maskScreenLabels=$true}
    }
    if ($UserAgentOverride) {
        $effectiveUserAgent = $UserAgentOverride
        $requestedVersionMatch = [regex]::Match($effectiveUserAgent, '(?:Chrome|Chromium)/(?<full>\d+(?:\.\d+){0,3})')
        if ($requestedVersionMatch.Success) {
            $effectiveUserAgent = [regex]::Replace(
                $effectiveUserAgent,
                '((?:Chrome|Chromium)/)\d+(?:\.\d+){0,3}',
                "`${1}$reducedProductVersion",
                1
            )
        }
        $config.userAgent.ua = $effectiveUserAgent
        # Keep the legacy UA and User-Agent Client Hints on one browser
        # version. Exposing Chrome 149 in navigator.userAgent while
        # navigator.userAgentData still reports Chromium 153 is an explicit
        # cross-surface contradiction and is classified as browser tampering.
        $uaVersionMatch = [regex]::Match($effectiveUserAgent, '(?:Chrome|Chromium)/(?<full>\d+(?:\.\d+){0,3})')
        if ($uaVersionMatch.Success) {
            $overrideBrandVersions = Get-ChromiumBrandVersionLists $productVersion
            $config.userAgent.uaCH.fullVersion = $productVersion
            $config.userAgent.uaCH.brands = @($overrideBrandVersions.Brands)
            $config.userAgent.uaCH.fullVersionList = @($overrideBrandVersions.FullVersionList)
        }
    }

    if ($true) {
        $config.seed = $seed
        $fontPolicyPath = Join-Path $PSScriptRoot 'font-policy-windows.json'
        if (-not (Test-Path -LiteralPath $fontPolicyPath)) {
            $fontPolicyPath = Join-Path $PSScriptRoot 'electron-ui/font-policy-windows.json'
        }
        $config.fonts = Get-Content -LiteralPath $fontPolicyPath -Raw -Encoding UTF8 | ConvertFrom-Json
        # Preserve JSON array shape even when the locale selects one voice.
        $config.voices = [object[]]@($voices)
        # Keep generated UI fonts consistent with the selected Chinese script.
        $config.systemFont = Get-WindowsSystemFont $locale
        $config.normalizeGenericFonts = $locale.StartsWith('en-')
        $config.hardwareConcurrency = if ($selectedHardware) { $selectedHardware.Threads } else { 16 }
        $config.deviceMemory = if ($selectedHardware) { $selectedHardware.Memory } else { 8 }
        # All generated Windows profiles are desktop profiles. Do not leak the
        # host PC's touchscreen digitizer into navigator.maxTouchPoints or the
        # pointer/hover media-query surface.
        $config.maxTouchPoints = 0
        if ($selectedHardware) { $config.cpuProfile = $selectedHardware.Cpu }
        if (-not $NativeResolution) { $config.deviceScaleFactor = $scale }
        $config.canvas = @{mode='renderer-noise'}
        # Stable profile-level values are reused on every site and every launch.
        $config.audioNoise = $true
        # The bundled 158 kernel shares stable rect offsets across Element
        # and Range, including origin movement and ancestor transforms.
        $config.clientRectsNoise = $true
        $namedGraphicsProfiles = @{
            rx6600  = @{ vendor='Google Inc. (AMD)'; renderer='ANGLE (AMD, AMD Radeon RX 6600 (0x000073FF) Direct3D11 vs_5_0 ps_5_0, D3D11)'; webgpuVendor='amd'; webgpuArchitecture='rdna-2' }
            rx580   = @{ vendor='Google Inc. (AMD)'; renderer='ANGLE (AMD, Radeon RX 580 Series (0x000067DF) Direct3D11 vs_5_0 ps_5_0, D3D11)'; webgpuVendor='amd'; webgpuArchitecture='gcn-4' }
            rx5600xt = @{ vendor='Google Inc. (AMD)'; renderer='ANGLE (AMD, AMD Radeon RX 5600 XT (0x0000731F) Direct3D11 vs_5_0 ps_5_0, D3D11)'; webgpuVendor='amd'; webgpuArchitecture='rdna-1' }
            rx6700xt = @{ vendor='Google Inc. (AMD)'; renderer='ANGLE (AMD, AMD Radeon RX 6700 XT (0x000073DF) Direct3D11 vs_5_0 ps_5_0, D3D11)'; webgpuVendor='amd'; webgpuArchitecture='rdna-2' }
            rx7600  = @{ vendor='Google Inc. (AMD)'; renderer='ANGLE (AMD, AMD Radeon RX 7600 (0x00007480) Direct3D11 vs_5_0 ps_5_0, D3D11)'; webgpuVendor='amd'; webgpuArchitecture='rdna-3' }
            uhd620  = @{ vendor='Google Inc. (Intel)'; renderer='ANGLE (Intel, Intel(R) UHD Graphics 620 (0x00005917) Direct3D11 vs_5_0 ps_5_0, D3D11)'; webgpuVendor='intel'; webgpuArchitecture='gen-9.5' }
            uhd630  = @{ vendor='Google Inc. (Intel)'; renderer='ANGLE (Intel, Intel(R) UHD Graphics 630 (0x00003E92) Direct3D11 vs_5_0 ps_5_0, D3D11-27.20.100.8681)'; webgpuVendor='intel'; webgpuArchitecture='gen-9' }
            uhd730  = @{ vendor='Google Inc. (Intel)'; renderer='ANGLE (Intel, Intel(R) UHD Graphics 730 (0x00004692) Direct3D11 vs_5_0 ps_5_0, D3D11)'; webgpuVendor='intel'; webgpuArchitecture='gen-12.1' }
            uhd770  = @{ vendor='Google Inc. (Intel)'; renderer='ANGLE (Intel, Intel(R) UHD Graphics 770 (0x00004680) Direct3D11 vs_5_0 ps_5_0, D3D11)'; webgpuVendor='intel'; webgpuArchitecture='gen-12.2' }
            irisxe  = @{ vendor='Google Inc. (Intel)'; renderer='ANGLE (Intel, Intel(R) Iris(R) Xe Graphics (0x00009A49) Direct3D11 vs_5_0 ps_5_0, D3D11)'; webgpuVendor='intel'; webgpuArchitecture='gen-12lp' }
            gtx1050 = @{ vendor='Google Inc. (NVIDIA)'; renderer=$validatedGtx1050Renderer; webgpuVendor='nvidia'; webgpuArchitecture='pascal' }
            gtx1650 = @{ vendor='Google Inc. (NVIDIA)'; renderer='ANGLE (NVIDIA, NVIDIA GeForce GTX 1650 (0x00001F82) Direct3D11 vs_5_0 ps_5_0, D3D11)'; webgpuVendor='nvidia'; webgpuArchitecture='turing' }
            gtx1660 = @{ vendor='Google Inc. (NVIDIA)'; renderer='ANGLE (NVIDIA, NVIDIA GeForce GTX 1660 (0x00002184) Direct3D11 vs_5_0 ps_5_0, D3D11)'; webgpuVendor='nvidia'; webgpuArchitecture='turing' }
            rtx2060 = @{ vendor='Google Inc. (NVIDIA)'; renderer='ANGLE (NVIDIA, NVIDIA GeForce RTX 2060 (0x00001F08) Direct3D11 vs_5_0 ps_5_0, D3D11)'; webgpuVendor='nvidia'; webgpuArchitecture='turing' }
            rtx3050 = @{ vendor='Google Inc. (NVIDIA)'; renderer='ANGLE (NVIDIA, NVIDIA GeForce RTX 3050 (0x00002507) Direct3D11 vs_5_0 ps_5_0, D3D11)'; webgpuVendor='nvidia'; webgpuArchitecture='ampere' }
            rtx3060 = @{ vendor='Google Inc. (NVIDIA)'; renderer='ANGLE (NVIDIA, NVIDIA GeForce RTX 3060 (0x00002503) Direct3D11 vs_5_0 ps_5_0, D3D11)'; webgpuVendor='nvidia'; webgpuArchitecture='ampere' }
            rtx3070 = @{ vendor='Google Inc. (NVIDIA)'; renderer='ANGLE (NVIDIA, NVIDIA GeForce RTX 3070 (0x00002484) Direct3D11 vs_5_0 ps_5_0, D3D11)'; webgpuVendor='nvidia'; webgpuArchitecture='ampere' }
            rtx4060 = @{ vendor='Google Inc. (NVIDIA)'; renderer='ANGLE (NVIDIA, NVIDIA GeForce RTX 4060 (0x00002882) Direct3D11 vs_5_0 ps_5_0, D3D11)'; webgpuVendor='nvidia'; webgpuArchitecture='ada' }
            rtx4070 = @{ vendor='Google Inc. (NVIDIA)'; renderer='ANGLE (NVIDIA, NVIDIA GeForce RTX 4070 (0x00002786) Direct3D11 vs_5_0 ps_5_0, D3D11)'; webgpuVendor='nvidia'; webgpuArchitecture='ada' }
            rtx4080 = @{ vendor='Google Inc. (NVIDIA)'; renderer='ANGLE (NVIDIA, NVIDIA GeForce RTX 4080 (0x00002704) Direct3D11 vs_5_0 ps_5_0, D3D11)'; webgpuVendor='nvidia'; webgpuArchitecture='ada' }
            rx5700xt = @{ vendor='Google Inc. (AMD)'; renderer='ANGLE (AMD, AMD Radeon RX 5700 XT (0x0000731F) Direct3D11 vs_5_0 ps_5_0, D3D11)'; webgpuVendor='amd'; webgpuArchitecture='rdna-1' }
            rx6800xt = @{ vendor='Google Inc. (AMD)'; renderer='ANGLE (AMD, AMD Radeon RX 6800 XT (0x000073BF) Direct3D11 vs_5_0 ps_5_0, D3D11)'; webgpuVendor='amd'; webgpuArchitecture='rdna-2' }
            rx7800xt = @{ vendor='Google Inc. (AMD)'; renderer='ANGLE (AMD, AMD Radeon RX 7800 XT (0x0000747E) Direct3D11 vs_5_0 ps_5_0, D3D11)'; webgpuVendor='amd'; webgpuArchitecture='rdna-3' }
        }
        if ($selectedHardware) {
            $graphics = $namedGraphicsProfiles[$selectedHardware.Model]
            $config.webgl = @{
                unmaskedVendor = $graphics.vendor
                unmaskedRenderer = $graphics.renderer
            }
            $config.webgpu = @{
                vendor = $graphics.webgpuVendor
                architecture = $graphics.webgpuArchitecture
            }
        }
        elseif ($GraphicsVendor -eq 'real') {
            # Compatibility isolation: seed-driven WebGL pixels remain
            # isolated while report identity stays coherent with the host.
            $config.webgl = @{
                unmaskedVendor = 'Google Inc. (AMD)'
                unmaskedRenderer = 'ANGLE (AMD, AMD Radeon(TM) Graphics (0x000013C0) Direct3D11 vs_5_0 ps_5_0, D3D11)'
            }
            $config.webgpu = @{vendor='amd'; architecture='rdna-2'}
        }
        elseif ($GraphicsVendor -eq 'backend') {
            # Genuine isolation: switch the real ANGLE backend so renderer
            # metadata and pixel output change together. Do not override GPU
            # strings or WebGPU adapter information in this mode.
            $config.webgl = @{angleBackend=$AngleBackend}
        }
        else {
            # Full library profile: renderer, parameters, extensions, shader
            # precision and WebGPU identity are selected together by seed.
            $config.webgl = @{randomize=$true; randomizeVendor=$GraphicsVendor}
        }
        # Keep the Battery Status tuple physically coherent. chargingTime=0 at
        # a partial level and a finite dischargingTime while charging are both
        # impossible combinations and expose the profile as synthesized.
        $config.battery = if ($charging) {
            @{charging=$true; level=$batteryLevel; chargingTime=3600; dischargingTime='Infinity'}
        } else {
            @{charging=$false; level=$batteryLevel; chargingTime='Infinity'; dischargingTime=10800}
        }
        $config.geoResolve = @{enabled=$false}
        $config.portScan = @{enabled=$true}
    }
    if ($CpuThreads -gt 0) { $config.hardwareConcurrency = $CpuThreads }
    if ($MemoryGB -gt 0) { $config.deviceMemory = $MemoryGB }
    if ($CanvasMode -ne 'auto') { $config.canvas = @{mode=$CanvasMode} }
    if ($AudioIsolation -ne 'auto') { $config.audioNoise = ($AudioIsolation -eq 'on') }
    if ($PortScanProtection -ne 'auto') { $config.portScan = @{enabled=($PortScanProtection -eq 'on')} }
    $configJson = $config | ConvertTo-Json -Depth 12
    [System.IO.File]::WriteAllText($configPath, $configJson, [System.Text.UTF8Encoding]::new($false))
    Write-Output "__ENVORA_CONFIG__=$configPath"

    if (-not $NoLaunch) {
        $arguments = @(
            "--fp-config=$configPath", "--user-data-dir=$userDataDir", "--lang=$locale",
            '--disable-features=OmniboxEverywhere,OmniboxEverywhereFre', '--disable-background-mode',
            '--no-first-run', '--no-default-browser-check', '--new-window',
            $(if ($StartUrl) { $StartUrl } else { 'chrome://newtab/' })
        )
        if ($DebugPort -gt 0) {
            $arguments = @("--remote-debugging-address=127.0.0.1", "--remote-debugging-port=$DebugPort") + $arguments
        }
        Start-Process -FilePath $chrome -ArgumentList $arguments | Out-Null
    }

    $results += [pscustomobject]@{
        Environment = $i + 1
        SessionId = $sessionId
        ExitIp = $geo.query
        Country = $geo.countryCode
        Protocol = $geo.ProxyScheme
        City = $geo.city
        Timezone = $geo.timezone
        Locale = $locale
        Cpu = $config.hardwareConcurrency
        MemoryGB = $config.deviceMemory
        Gpu = $gpu.Name
        Scale = $scale
        Config = $configPath
    }
}

$results | Format-Table -AutoSize
