<?php
header('Content-Type: application/json; charset=utf-8');

if (($_SERVER['REQUEST_METHOD'] ?? '') !== 'POST') {
    http_response_code(405);
    echo json_encode(['ok' => false, 'error' => 'Method not allowed']);
    exit;
}

$rawInput = file_get_contents('php://input');
$payload = json_decode($rawInput ?: '{}', true);
if (!is_array($payload)) {
    $payload = $_POST;
}

$secret = 'auracode-online-vip-2026-7c3e9a5d2f18';
$label = trim((string)($payload['label'] ?? ''));
$prefix = strtoupper(preg_replace('/[^A-Z0-9]/i', '', $label));
if (strlen($prefix) >= 2) {
    $id = substr($prefix, 0, 8);
} else {
    $id = strtoupper(substr(bin2hex(random_bytes(4)), 0, 8));
}

$sig = strtoupper(substr(hash_hmac('sha256', $id, $secret), 0, 12));
$key = "MYSTACK-{$id}-{$sig}";

$dataDir = dirname(__DIR__) . DIRECTORY_SEPARATOR . 'data';
if (!is_dir($dataDir)) {
    @mkdir($dataDir, 0755, true);
}
$storeFile = $dataDir . DIRECTORY_SEPARATOR . 'keys.json';
$list = [];
if (is_file($storeFile)) {
    $decoded = json_decode((string)file_get_contents($storeFile), true);
    if (is_array($decoded)) {
        $list = $decoded;
    }
}
$list[$key] = [
    'id' => $id,
    'label' => $label,
    'createdAt' => gmdate('c'),
    'active' => true,
    'expiresAt' => null
];
@file_put_contents($storeFile, json_encode($list, JSON_PRETTY_PRINT | JSON_UNESCAPED_UNICODE));

echo json_encode([
    'ok' => true,
    'key' => $key,
    'id' => $id
]);
