$ErrorActionPreference = 'Stop'
[Console]::InputEncoding = New-Object System.Text.UTF8Encoding($false)
[Console]::OutputEncoding = New-Object System.Text.UTF8Encoding($false)
Add-Type -AssemblyName UIAutomationClient
Add-Type -AssemblyName UIAutomationTypes
Add-Type -Path @((Join-Path $PSScriptRoot 'window-text.cs'),(Join-Path $PSScriptRoot 'window-sidebar.cs'),(Join-Path $PSScriptRoot 'window-activation.cs'),(Join-Path $PSScriptRoot 'window-uia.cs')) -ReferencedAssemblies @('UIAutomationClient','UIAutomationTypes','WindowsBase','System.Core')
while ($null -ne ($requestLine = [Console]::ReadLine())) {
    $request = $null
    try {
        $request = $requestLine | ConvertFrom-Json
        $p = $request.params
        if ($p.deadline -and [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds() -gt [long]$p.deadline) { throw 'REQUEST_EXPIRED|窗口操作已过期，请检查当前状态' }
        $result = switch ($request.method) {
            'snapshot' { if($p.resetContext){ [EggistWindow.Uia]::Attach([string]$p.windowId) }else{ [EggistWindow.Uia]::Capture([string]$p.windowId, -not [bool]$p.light) } }
            'attach' { [EggistWindow.Uia]::Attach([string]$p.windowId) }
            'openProject' { [EggistWindow.Uia]::OpenProject([string]$p.windowId, [string]$p.projectName, [string]$p.chatTitle) }
            'openThread' { [EggistWindow.Uia]::OpenThread([string]$p.windowId, [string]$p.projectName, [string]$p.threadId, [string]$p.chatTitle) }
            'verifyThread' { [EggistWindow.Uia]::VerifyThread([string]$p.windowId, [string]$p.identity, [string]$p.projectName, [string]$p.threadId, [string]$p.chatTitle) }
            'draft' { [EggistWindow.Uia]::SetDraft([string]$p.windowId, [string]$p.identity, [string]$p.expected, [string]$p.text) }
            'send' { [EggistWindow.Uia]::Send([string]$p.windowId, [string]$p.identity, [string]$p.expected) }
            'stop' { [EggistWindow.Uia]::Stop([string]$p.windowId, [string]$p.identity) }
            default { throw 'INVALID_METHOD|不支持的窗口操作' }
        }
        $response = @{ id = $request.id; result = $result }
    } catch {
        $exception = $_.Exception
        while ($null -ne $exception.InnerException) { $exception = $exception.InnerException }
        $parts = $exception.Message -split '\|', 2
        $code = 'UIA_ERROR'
        $message = '无法操作官方窗口，请检查窗口状态后重新连接'
        if ($parts.Count -eq 2 -and $parts[0] -match '^[A-Z_]+$') { $code = $parts[0]; $message = $parts[1] }
        $response = @{ id = $request.id; error = @{ code = $code; message = $message } }
    }
    [Console]::WriteLine(($response | ConvertTo-Json -Depth 30 -Compress))
}
