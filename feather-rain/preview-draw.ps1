# 用 GDI+ 把 preview.json 里的绘制指令渲染成 PNG（无浏览器环境下的画面自检）
# 用法: pwsh -File preview-draw.ps1
Add-Type -AssemblyName System.Drawing

$root = Split-Path -Parent $MyInvocation.MyCommand.Path
$json = Get-Content (Join-Path $root 'preview.json') -Raw -Encoding UTF8 | ConvertFrom-Json
$W = [int]$json.W
$H = [int]$json.H

$bmp = New-Object System.Drawing.Bitmap($W, $H)
$g = [System.Drawing.Graphics]::FromImage($bmp)
$g.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::AntiAlias
$g.PixelOffsetMode = [System.Drawing.Drawing2D.PixelOffsetMode]::HighQuality
$g.Clear([System.Drawing.Color]::FromArgb(255, 205, 216, 230))

function To-Color($c) {
  if ($null -eq $c) { return $null }
  $a = [int][Math]::Round([Math]::Min(255, [Math]::Max(0, $c[3] * 255)))
  $r = [int][Math]::Min(255, [Math]::Max(0, [Math]::Round($c[0])))
  $gg = [int][Math]::Min(255, [Math]::Max(0, [Math]::Round($c[1])))
  $b = [int][Math]::Min(255, [Math]::Max(0, [Math]::Round($c[2])))
  return [System.Drawing.Color]::FromArgb($a, $r, $gg, $b)
}

$nFill = 0; $nStroke = 0
foreach ($cmd in $json.out) {
  if ($cmd.t -eq 'f') {
    $pts = New-Object 'System.Drawing.PointF[]' $cmd.pts.Count
    for ($i = 0; $i -lt $cmd.pts.Count; $i++) {
      $pts[$i] = New-Object System.Drawing.PointF([single]$cmd.pts[$i][0], [single]$cmd.pts[$i][1])
    }
    $brush = $null
    if ($null -ne $cmd.g) {
      $p0 = New-Object System.Drawing.PointF([single]$cmd.g[0][0], [single]$cmd.g[0][1])
      $p1 = New-Object System.Drawing.PointF([single]$cmd.g[1][0], [single]$cmd.g[1][1])
      $stops = $cmd.stops
      if ($stops.Count -ge 2 -and ($p0.X -ne $p1.X -or $p0.Y -ne $p1.Y)) {
        $cols = New-Object 'System.Drawing.Color[]' $stops.Count
        $poss = New-Object 'single[]' $stops.Count
        for ($i = 0; $i -lt $stops.Count; $i++) {
          $cols[$i] = To-Color $stops[$i][1]
          $poss[$i] = [single]$stops[$i][0]
        }
        try {
          $brush = New-Object System.Drawing.Drawing2D.LinearGradientBrush($p0, $p1, $cols[0], $cols[$cols.Count - 1])
          $brush.WrapMode = [System.Drawing.Drawing2D.WrapMode]::Clamp
          $blend = New-Object System.Drawing.Drawing2D.ColorBlend
          $blend.Colors = $cols
          $blend.Positions = $poss
          $brush.InterpolationColors = $blend
        } catch { $brush = $null }
      }
      if ($null -eq $brush) {
        $mid = $stops[[int]($stops.Count / 2)][1]
        $c = To-Color $mid
        if ($c) { $brush = New-Object System.Drawing.SolidBrush($c) }
      }
    } else {
      $c = To-Color $cmd.c
      if ($c) { $brush = New-Object System.Drawing.SolidBrush($c) }
    }
    if ($null -ne $brush) {
      try { $g.FillPolygon($brush, $pts) } catch {}
      $brush.Dispose()
      $nFill++
    }
  }
  elseif ($cmd.t -eq 's') {
    $c = To-Color $cmd.c
    if ($c) {
      $w = [single]([Math]::Max(0.5, $cmd.w))
      $pen = New-Object System.Drawing.Pen($c, $w)
      if ($cmd.cap -eq 'round') {
        $pen.StartCap = [System.Drawing.Drawing2D.LineCap]::Round
        $pen.EndCap = [System.Drawing.Drawing2D.LineCap]::Round
      }
      $pts = New-Object 'System.Drawing.PointF[]' $cmd.pts.Count
      for ($i = 0; $i -lt $cmd.pts.Count; $i++) {
        $pts[$i] = New-Object System.Drawing.PointF([single]$cmd.pts[$i][0], [single]$cmd.pts[$i][1])
      }
      try { $g.DrawLines($pen, $pts) } catch {}
      $pen.Dispose()
      $nStroke++
    }
  }
}

$outPath = Join-Path $root 'preview.png'
$bmp.Save($outPath, [System.Drawing.Imaging.ImageFormat]::Png)
$g.Dispose(); $bmp.Dispose()
Write-Host "已渲染 $nFill 个填充 / $nStroke 条描边 → preview.png"
