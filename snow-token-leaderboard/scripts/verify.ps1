param(
  [string]$BaseUrl = "http://127.0.0.1:18080"
)

$ErrorActionPreference = "Stop"
$script:Failures = 0
$script:Checks = 0

function Check {
  param([string]$Name, [scriptblock]$Condition, [string]$Detail = "")
  $script:Checks++
  try {
    $ok = & $Condition
  } catch {
    $ok = $false
    if (-not $Detail) { $Detail = $_.Exception.Message }
  }
  if ($ok) {
    Write-Output "[PASS] $Name"
  } else {
    $script:Failures++
    Write-Output "[FAIL] $Name $Detail"
  }
}

function Get-Json {
  param([string]$Path)
  Invoke-RestMethod -Uri ($BaseUrl + $Path) -Method Get -TimeoutSec 20
}

function Post-Json {
  param([string]$Path, $Body)
  Invoke-RestMethod -Uri ($BaseUrl + $Path) -Method Post -ContentType "application/json; charset=utf-8" -Body ($Body | ConvertTo-Json -Depth 8) -TimeoutSec 30
}

function Get-Status {
  param([string]$Path, [string]$Method = "Get", $Body)
  try {
    if ($Method -eq "Post") {
      Invoke-WebRequest -Uri ($BaseUrl + $Path) -Method Post -ContentType "application/json" -Body ($Body | ConvertTo-Json -Depth 8) -TimeoutSec 30 | Out-Null
    } else {
      Invoke-WebRequest -Uri ($BaseUrl + $Path) -Method Get -TimeoutSec 30 | Out-Null
    }
    return 200
  } catch {
    return [int]$_.Exception.Response.StatusCode.value__
  }
}

Write-Output "== health =="
$health = Get-Json "/api/v1/health"
Check "health.ok" { $health.ok -eq $true }

Write-Output "== stats/global =="
$global = Get-Json "/api/v1/stats/global?range=7d"
Check "global.range=7d" { $global.range -eq "7d" }
Check "global.days=7" { $global.days -eq 7 }
Check "global.daily 长度=7" { $global.daily.Count -eq 7 }
Check "global.users>0" { $global.users -gt 0 }
Check "global.cacheHitRate 0~1" { $global.cacheHitRate -ge 0 -and $global.cacheHitRate -le 1 }
Check "global.successRate 0~1" { $global.successRate -ge 0 -and $global.successRate -le 1 }

Write-Output "== stats/models =="
$models = Get-Json "/api/v1/stats/models?range=7d"
Check "stats/models 200 与 range" { $models.range -eq "7d" }
Check "stats/models totalTokens 为正" { $models.totalTokens -gt 0 }
Check "stats/models totalModels 字段" { $models.totalModels -ge 1 }
Check "stats/models items 非空数组" { $null -ne $models.items -and @($models.items).Count -ge 1 }
Check "stats/models items 含 users" { $models.items[0].PSObject.Properties.Name -contains "users" }
Check "stats/models truncated 字段" { $models.PSObject.Properties.Name -contains "truncated" }

Write-Output "== leaderboard =="
$board = Get-Json "/api/v1/leaderboard?range=7d&sortBy=total_tokens&page=1&pageSize=50"
Check "leaderboard.totalUsers=15" { $board.totalUsers -eq 15 }
Check "leaderboard.items=15" { $board.items.Count -eq 15 }
Check "leaderboard 排名递增" { $board.items[0].rank -eq 1 -and $board.items[1].rank -eq 2 }
Check "leaderboard 含 topModel" { $board.items[0].PSObject.Properties.Name -contains "topModel" }
Check "leaderboard 总量降序" { $board.items[0].totalTokens -ge $board.items[1].totalTokens }
$sorted = Get-Json "/api/v1/leaderboard?range=7d&sortBy=requests&page=1&pageSize=50"
Check "sortBy=requests 降序" { $sorted.items[0].requests -ge $sorted.items[1].requests }
$search = Get-Json ("/api/v1/leaderboard?range=7d&search=" + [uri]::EscapeDataString($board.items[0].displayName))
Check "search 命中" { $search.items.Count -ge 1 }

Write-Output "== users/{clientId}/models =="
$userModels = Get-Json ("/api/v1/users/" + $board.items[0].clientId + "/models?range=7d")
Check "users/{clientId}/models 200" { $userModels.range -eq "7d" -and @($userModels.items).Count -ge 1 }
Check "users/{clientId}/models users=1" { $userModels.items[0].users -eq 1 }

Write-Output "== report 幂等 =="
$clientId = "verify-client-0001"
$clientSecret = "0123456789abcdef0123456789abcdef"
$reportBody = @{
  clientId = $clientId
  clientSecret = $clientSecret
  displayName = "验证用户"
  range = "7d"
  records = @(
    @{
      date = (Get-Date).ToString("yyyy-MM-dd")
      modelName = "verify-model"
      totalTokens = 1000
      inputTokens = 600
      outputTokens = 400
      cacheReadTokens = 0
      cacheWriteTokens = 0
      requests = 2
      errors = 0
    }
  )
}
$first = Post-Json "/api/v1/usage/report" $reportBody
$second = Post-Json "/api/v1/usage/report" $reportBody
Check "重复上报不翻倍" { $second.myTokens -eq $first.myTokens }
Check "上报后进入排名" { $second.rank -ge 1 -and $second.totalUsers -ge 15 }
Check "leaderboardUrl 含 me" { $second.leaderboardUrl -like "*me=*" }

$badSecret = $reportBody.Clone()
$badSecret.clientSecret = "ffffffffffffffffffffffffffffffff"
Check "错误 secret=403" { (Get-Status "/api/v1/usage/report" "Post" $badSecret) -eq 403 }

$negative = $reportBody.Clone()
$negative.records = @(@{
  date = (Get-Date).ToString("yyyy-MM-dd")
  modelName = "verify-model"
  totalTokens = -1
  inputTokens = 0
  outputTokens = 0
  cacheReadTokens = 0
  cacheWriteTokens = 0
  requests = 1
  errors = 0
})
Check "负数=400" { (Get-Status "/api/v1/usage/report" "Post" $negative) -eq 400 }

Write-Output "== rank =="
$rank = Get-Json ("/api/v1/usage/rank?clientId=" + $clientId + "&range=7d")
Check "rank.clientId 排名一致" { $rank.rank -eq $second.rank -and $rank.myTokens -eq $second.myTokens }
Check "rank 有 prevUser 差值" { ($null -eq $rank.prevUser) -or ($rank.prevUser.gapTokens -ge 0) }

Write-Output "== cors =="
$resp = Invoke-WebRequest -Uri ($BaseUrl + "/api/v1/health") -Headers @{ Origin = "https://example.com" } -TimeoutSec 20
Check "Access-Control-Allow-Origin" { $resp.Headers["Access-Control-Allow-Origin"] -ne $null }

Write-Output "== 静态站点 =="
$html = Invoke-WebRequest -Uri ($BaseUrl + "/") -TimeoutSec 20
Check "GET / 200 html" { $html.StatusCode -eq 200 -and $html.Content -match "<html" }

Write-Output ""
Write-Output ("检查 " + $script:Checks + " 项，失败 " + $script:Failures + " 项")
if ($script:Failures -gt 0) { exit 1 }
