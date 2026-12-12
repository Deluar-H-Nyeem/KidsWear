$ErrorActionPreference = "Stop"
Add-Type -AssemblyName System.Net.Http

$root = [System.IO.Path]::GetFullPath($PSScriptRoot)
$rootPrefix = $root.TrimEnd([System.IO.Path]::DirectorySeparatorChar) + [System.IO.Path]::DirectorySeparatorChar
$catalogPath = Join-Path $root "data\catalog.js"
$catalogSource = Get-Content -LiteralPath $catalogPath -Raw -Encoding UTF8
$catalogMatch = [System.Text.RegularExpressions.Regex]::Match($catalogSource, '(?s)^\s*window\.CHILDWEAR_CATALOG\s*=\s*(\{.*\})\s*;\s*$')
if (-not $catalogMatch.Success) { throw "catalog.js must assign a valid ChildWear catalog." }
$catalog = ConvertFrom-Json -InputObject $catalogMatch.Groups[1].Value
$products = @{}
$catalog.products | ForEach-Object { $products[[string]$_.id] = $_ }
$allowedSizes = @{}
$catalog.sizes | ForEach-Object { $allowedSizes[[string]$_] = $true }
$localizedSizes = @{
    "1–2 years" = "১–২ বছর"
    "2–3 years" = "২–৩ বছর"
    "3–4 years" = "৩–৪ বছর"
    "4–5 years" = "৪–৫ বছর"
    "5–6 years" = "৫–৬ বছর"
}
$rateLimits = @{}

function Write-Response {
    param(
        [System.Net.HttpListenerContext]$Context,
        [int]$StatusCode,
        [string]$ContentType,
        [byte[]]$Body
    )

    $Context.Response.StatusCode = $StatusCode
    $Context.Response.ContentType = $ContentType
    $Context.Response.ContentEncoding = [System.Text.Encoding]::UTF8
    $Context.Response.ContentLength64 = $Body.LongLength
    if ($Context.Request.HttpMethod -ne "HEAD" -and $Body.Length -gt 0) {
        $Context.Response.OutputStream.Write($Body, 0, $Body.Length)
    }
    $Context.Response.Close()
}

function Write-JsonResponse {
    param(
        [System.Net.HttpListenerContext]$Context,
        [int]$StatusCode,
        [object]$Value
    )

    $json = ConvertTo-Json -InputObject $Value -Depth 8 -Compress
    Write-Response -Context $Context -StatusCode $StatusCode -ContentType "application/json; charset=utf-8" -Body ([System.Text.Encoding]::UTF8.GetBytes($json))
}

function Send-WhatsAppOrder {
    param(
        [string]$ImagePath,
        [string]$Caption
    )

    $token = [Environment]::GetEnvironmentVariable("WHATSAPP_ACCESS_TOKEN")
    $phoneNumberId = [Environment]::GetEnvironmentVariable("WHATSAPP_PHONE_NUMBER_ID")
    $apiVersion = [Environment]::GetEnvironmentVariable("WHATSAPP_API_VERSION")
    if ([string]::IsNullOrWhiteSpace($token) -or [string]::IsNullOrWhiteSpace($phoneNumberId) -or [string]::IsNullOrWhiteSpace($apiVersion)) {
        throw [System.InvalidOperationException]::new("WhatsApp Cloud API is not configured. Set WHATSAPP_ACCESS_TOKEN, WHATSAPP_PHONE_NUMBER_ID and WHATSAPP_API_VERSION on the server.")
    }
    if ($apiVersion -notmatch "^v\d+\.\d+$" -or $phoneNumberId -notmatch "^\d+$") {
        throw [System.InvalidOperationException]::new("WhatsApp Cloud API configuration is invalid.")
    }
    if (-not (Test-Path -LiteralPath $ImagePath -PathType Leaf)) {
        throw [System.IO.FileNotFoundException]::new("The selected product image is missing.")
    }

    $client = [System.Net.Http.HttpClient]::new()
    $client.Timeout = [TimeSpan]::FromSeconds(25)
    $client.DefaultRequestHeaders.Authorization = [System.Net.Http.Headers.AuthenticationHeaderValue]::new("Bearer", $token)
    try {
        $baseUrl = "https://graph.facebook.com/$apiVersion/$phoneNumberId"
        $form = [System.Net.Http.MultipartFormDataContent]::new()
        $null = $form.Add([System.Net.Http.StringContent]::new("whatsapp"), "messaging_product")
        $imageBytes = [System.IO.File]::ReadAllBytes($ImagePath)
        $imageContent = [System.Net.Http.ByteArrayContent]::new($imageBytes)
        $imageContent.Headers.ContentType = [System.Net.Http.Headers.MediaTypeHeaderValue]::new("image/png")
        $null = $form.Add($imageContent, "file", [System.IO.Path]::GetFileName($ImagePath))
        $mediaResponse = $client.PostAsync("$baseUrl/media", $form).GetAwaiter().GetResult()
        $mediaBody = $mediaResponse.Content.ReadAsStringAsync().GetAwaiter().GetResult()
        if (-not $mediaResponse.IsSuccessStatusCode) {
            throw [System.InvalidOperationException]::new("WhatsApp image upload failed (HTTP $([int]$mediaResponse.StatusCode)).")
        }

        $mediaResult = ConvertFrom-Json -InputObject $mediaBody -ErrorAction Stop
        if ([string]::IsNullOrWhiteSpace([string]$mediaResult.id)) {
            throw [System.InvalidOperationException]::new("WhatsApp did not return an image media ID.")
        }

        $message = @{
            messaging_product = "whatsapp"
            to = "8801618676770"
            type = "image"
            image = @{
                id = [string]$mediaResult.id
                caption = $Caption
            }
        } | ConvertTo-Json -Depth 8 -Compress
        $messageContent = [System.Net.Http.StringContent]::new($message, [System.Text.Encoding]::UTF8, "application/json")
        $messageResponse = $client.PostAsync("$baseUrl/messages", $messageContent).GetAwaiter().GetResult()
        $messageBody = $messageResponse.Content.ReadAsStringAsync().GetAwaiter().GetResult()
        if (-not $messageResponse.IsSuccessStatusCode) {
            throw [System.InvalidOperationException]::new("WhatsApp could not send the order (HTTP $([int]$messageResponse.StatusCode)).")
        }

        $messageResult = ConvertFrom-Json -InputObject $messageBody -ErrorAction Stop
        $messageId = [string]$messageResult.messages[0].id
        if ([string]::IsNullOrWhiteSpace($messageId)) {
            throw [System.InvalidOperationException]::new("WhatsApp did not confirm the order message.")
        }
        return $messageId
    }
    finally {
        $client.Dispose()
    }
}

function Handle-Order {
    param([System.Net.HttpListenerContext]$Context)

    if ($Context.Request.ContentLength64 -gt 16384) {
        Write-JsonResponse -Context $Context -StatusCode 413 -Value @{ error = "Order details are too large." }
        return
    }
    if ($Context.Request.ContentLength64 -le 0) {
        Write-JsonResponse -Context $Context -StatusCode 400 -Value @{ error = "Order details are required." }
        return
    }

    $clientIp = $Context.Request.RemoteEndPoint.Address.ToString()
    $now = [DateTimeOffset]::UtcNow
    $recentRequests = @()
    if ($rateLimits.ContainsKey($clientIp)) {
        $recentRequests = @($rateLimits[$clientIp] | Where-Object { $_ -gt $now.AddMinutes(-1) })
    }
    if ($recentRequests.Count -ge 5) {
        Write-JsonResponse -Context $Context -StatusCode 429 -Value @{ error = "Too many order attempts. Please wait a minute and try again." }
        return
    }
    $rateLimits[$clientIp] = @($recentRequests) + @($now)

    $reader = [System.IO.StreamReader]::new($Context.Request.InputStream, $Context.Request.ContentEncoding)
    $body = $reader.ReadToEnd()
    $reader.Dispose()
    try {
        $order = ConvertFrom-Json -InputObject $body -ErrorAction Stop
    }
    catch [System.ArgumentException] {
        Write-JsonResponse -Context $Context -StatusCode 400 -Value @{ error = "Order details must be valid JSON." }
        return
    }

    $productId = [string]$order.productId
    if (-not $products.ContainsKey($productId)) {
        Write-JsonResponse -Context $Context -StatusCode 400 -Value @{ error = "Please choose a valid product." }
        return
    }
    $product = $products[$productId]
    $size = [string]$order.size
    if (-not $allowedSizes.ContainsKey($size)) {
        Write-JsonResponse -Context $Context -StatusCode 400 -Value @{ error = "Please choose an available size." }
        return
    }
    $quantity = 0
    if (-not [int]::TryParse([string]$order.quantity, [ref]$quantity) -or $quantity -lt 1 -or $quantity -gt 20) {
        Write-JsonResponse -Context $Context -StatusCode 400 -Value @{ error = "Quantity must be between 1 and 20." }
        return
    }

    $name = ([string]$order.customerName -replace "[\r\n]", " ").Trim()
    $phone = ([string]$order.customerPhone -replace "[\r\n]", "").Trim()
    $address = ([string]$order.address -replace "[\r\n]+", ", ").Trim()
    $phoneDigits = $phone -replace "\D", ""
    if ($name.Length -lt 2 -or $name.Length -gt 80) {
        Write-JsonResponse -Context $Context -StatusCode 400 -Value @{ error = "Enter your name (2-80 characters)." }
        return
    }
    if ($phone -notmatch "^[0-9+() -]{8,20}$" -or $phoneDigits.Length -lt 8) {
        Write-JsonResponse -Context $Context -StatusCode 400 -Value @{ error = "Enter a valid phone number." }
        return
    }
    if ($address.Length -lt 8 -or $address.Length -gt 400) {
        Write-JsonResponse -Context $Context -StatusCode 400 -Value @{ error = "Enter a complete delivery address." }
        return
    }
    if ([string]$order.paymentMethod -ne "cash_on_delivery") {
        Write-JsonResponse -Context $Context -StatusCode 400 -Value @{ error = "Cash on delivery is the available payment method." }
        return
    }

    $zone = [string]$order.deliveryZone
    if ($zone -eq "inside_dhaka") {
        $deliveryFee = 50
        $zoneLabel = "Inside Dhaka"
    }
    elseif ($zone -eq "outside_dhaka") {
        $deliveryFee = 150
        $zoneLabel = "Outside Dhaka"
    }
    else {
        Write-JsonResponse -Context $Context -StatusCode 400 -Value @{ error = "Please choose a delivery area." }
        return
    }

    $unitPrice = [int]$product.price
    $subtotal = $unitPrice * $quantity
    $total = $subtotal + $deliveryFee
    $orderReference = [Guid]::NewGuid().ToString("N").Substring(0, 8).ToUpperInvariant()
    $language = if ([string]$order.language -eq "bn") { "bn" } else { "en" }
    if ($language -eq "bn" -and $product.bn) {
        $productName = [string]$product.bn.title
        $productColor = [string]$product.bn.color
        $sizeLabel = $localizedSizes[$size]
        $zoneLabel = if ($zone -eq "inside_dhaka") { "ঢাকার ভেতরে" } else { "ঢাকার বাইরে" }
        $caption = @"
চাইল্ডওয়্যার অর্ডার #$orderReference
$productName
দাম: ৳$unitPrice × $quantity = ৳$subtotal
রং: $productColor
সাইজ: $sizeLabel
পরিমাণ: $quantity
ডেলিভারি: $zoneLabel (৳$deliveryFee)
মোট: ৳$total
পেমেন্ট: ক্যাশ অন ডেলিভারি

নাম: $name
ফোন: $phone
ঠিকানা: $address
"@
    }
    else {
        $caption = @"
ChildWear order #$orderReference
$($product.title)
Price: BDT $unitPrice x $quantity = BDT $subtotal
Colour: $($product.color)
Size: $size
Quantity: $quantity
Delivery: $zoneLabel (BDT $deliveryFee)
Total: BDT $total - Cash on delivery

Customer: $name
Phone: $phone
Address: $address
"@
    }
    $imagePath = Join-Path $root ([string]$product.image)

    try {
        $messageId = Send-WhatsAppOrder -ImagePath $imagePath -Caption $caption
        Write-JsonResponse -Context $Context -StatusCode 200 -Value @{
            ok = $true
            orderReference = $orderReference
            total = $total
        }
        Write-Host "Order $orderReference sent to WhatsApp."
    }
    catch [System.InvalidOperationException] {
        $errorMessage = $_.Exception.Message
        if ($errorMessage -like "WhatsApp Cloud API is not configured*") {
            Write-JsonResponse -Context $Context -StatusCode 503 -Value @{ error = $errorMessage }
        }
        else {
            Write-Host "Order $orderReference was not sent: $errorMessage"
            Write-JsonResponse -Context $Context -StatusCode 502 -Value @{ error = $errorMessage }
        }
    }
    catch [System.Net.Http.HttpRequestException] {
        Write-Host "Order $orderReference was not sent: WhatsApp network request failed."
        Write-JsonResponse -Context $Context -StatusCode 502 -Value @{ error = "WhatsApp could not be reached. Check the server connection and try again." }
    }
    catch [System.Threading.Tasks.TaskCanceledException] {
        Write-Host "Order $orderReference was not sent: WhatsApp request timed out."
        Write-JsonResponse -Context $Context -StatusCode 504 -Value @{ error = "WhatsApp took too long to respond. Please try again." }
    }
    catch [System.IO.FileNotFoundException] {
        Write-Host "Order $orderReference was not sent: product image is missing."
        Write-JsonResponse -Context $Context -StatusCode 500 -Value @{ error = "The product image could not be loaded. Please contact ChildWear." }
    }
    catch [System.ArgumentException] {
        Write-Host "Order $orderReference was not sent: WhatsApp returned an invalid response."
        Write-JsonResponse -Context $Context -StatusCode 502 -Value @{ error = "WhatsApp returned an invalid response. Please try again." }
    }
}

$listener = [System.Net.HttpListener]::new()
$listener.Prefixes.Add("http://127.0.0.1:8000/")
$listener.Start()
Write-Host "ChildWear is serving at http://127.0.0.1:8000/"
Write-Host "Set WHATSAPP_ACCESS_TOKEN, WHATSAPP_PHONE_NUMBER_ID and WHATSAPP_API_VERSION to enable image orders."

try {
    while ($listener.IsListening) {
        $context = $listener.GetContext()
        $path = [Uri]::UnescapeDataString($context.Request.Url.AbsolutePath)
        $method = $context.Request.HttpMethod
        if ($path -eq "/api/order" -and $method -eq "POST") {
            Handle-Order -Context $context
            continue
        }
        if ($method -ne "GET" -and $method -ne "HEAD") {
            Write-JsonResponse -Context $context -StatusCode 405 -Value @{ error = "Method not allowed." }
            continue
        }

        $relativePath = $path.TrimStart("/").Replace("/", [System.IO.Path]::DirectorySeparatorChar)
        if ([string]::IsNullOrWhiteSpace($relativePath)) { $relativePath = "index.html" }
        $filePath = [System.IO.Path]::GetFullPath((Join-Path $root $relativePath))
        if (-not $filePath.StartsWith($rootPrefix, [System.StringComparison]::OrdinalIgnoreCase) -or $filePath.EndsWith("server.ps1", [System.StringComparison]::OrdinalIgnoreCase)) {
            Write-JsonResponse -Context $context -StatusCode 403 -Value @{ error = "Forbidden." }
            continue
        }
        if (-not (Test-Path -LiteralPath $filePath -PathType Leaf)) {
            Write-JsonResponse -Context $context -StatusCode 404 -Value @{ error = "Not found." }
            continue
        }

        $extension = [System.IO.Path]::GetExtension($filePath).ToLowerInvariant()
        switch ($extension) {
            ".html" { $contentType = "text/html; charset=utf-8" }
            ".js" { $contentType = "text/javascript; charset=utf-8" }
            ".css" { $contentType = "text/css; charset=utf-8" }
            ".png" { $contentType = "image/png" }
            ".svg" { $contentType = "image/svg+xml" }
            ".ttf" { $contentType = "font/ttf" }
            default {
                Write-JsonResponse -Context $context -StatusCode 403 -Value @{ error = "File type not served." }
                continue
            }
        }
        $fileBytes = [System.IO.File]::ReadAllBytes($filePath)
        Write-Response -Context $context -StatusCode 200 -ContentType $contentType -Body $fileBytes
    }
}
finally {
    $listener.Stop()
    $listener.Close()
}
