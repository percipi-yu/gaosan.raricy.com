# 从 preview 里裁一块放大，用来检查单根羽毛的细节
# 用法: pwsh -File preview-crop.ps1 [x] [y] [w] [h] [缩放]
Add-Type -AssemblyName System.Drawing

$root = Split-Path -Parent $MyInvocation.MyCommand.Path
$src = Join-Path $root 'preview-desktop.png'
$x = if ($args.Count -ge 1) { [int]$args[0] } else { 460 }
$y = if ($args.Count -ge 2) { [int]$args[1] } else { 0 }
$w = if ($args.Count -ge 3) { [int]$args[2] } else { 340 }
$h = if ($args.Count -ge 4) { [int]$args[3] } else { 176 }
$k = if ($args.Count -ge 5) { [double]$args[4] } else { 2.6 }

$bmp = [System.Drawing.Bitmap]::FromFile($src)
$rect = New-Object System.Drawing.Rectangle($x, $y, $w, $h)
$crop = $bmp.Clone($rect, $bmp.PixelFormat)
$out = New-Object System.Drawing.Bitmap([int]($w * $k), [int]($h * $k))
$g = [System.Drawing.Graphics]::FromImage($out)
$g.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
$g.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::HighQuality
$g.PixelOffsetMode = [System.Drawing.Drawing2D.PixelOffsetMode]::HighQuality
$g.DrawImage($crop, 0, 0, $out.Width, $out.Height)
$g.Dispose()
$dest = Join-Path $root 'preview-zoom.png'
$out.Save($dest, [System.Drawing.Imaging.ImageFormat]::Png)
$out.Dispose(); $crop.Dispose(); $bmp.Dispose()
Write-Host "已裁切放大 → preview-zoom.png ($($w)x$h @ ${k}x)"
