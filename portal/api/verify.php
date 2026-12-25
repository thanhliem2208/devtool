<?php
header('Content-Type: application/json; charset=utf-8');

if (($_SERVER['REQUEST_METHOD'] ?? '') !== 'POST') {
    http_response_code(405);
    echo json_encode(['valid' => false, 'error' => 'Method not allowed']);
    exit;
}

$rawInput = file_get_contents('php://input');
$payload = json_decode($rawInput ?: '{}', true);
if (!is_array($payload)) {
    $payload = $_POST;
}

$key = strtoupper(trim((string)($payload['key'] ?? '')));
if (!preg_match('/^MYSTACK-([A-Z0-9]{2,16})-([A-F0-9]{12})$/', $key, $matches)) {
    http_response_code(400);
    echo json_encode(['valid' => false, 'error' => 'Định dạng Key VIP không hợp lệ.']);
    exit;
}

$secret = 'auracode-online-vip-2026-7c3e9a5d2f18';
$expectedSig = strtoupper(substr(hash_hmac('sha256', $matches[1], $secret), 0, 12));
if (!hash_equals($expectedSig, $matches[2])) {
    http_response_code(403);
    echo json_encode(['valid' => false, 'error' => 'Key VIP không hợp lệ.']);
    exit;
}

$storeFile = dirname(__DIR__) . DIRECTORY_SEPARATOR . 'data' . DIRECTORY_SEPARATOR . 'keys.json';
if (is_file($storeFile)) {
    $list = json_decode((string)file_get_contents($storeFile), true);
    if (is_array($list) && isset($list[$key])) {
        $entry = $list[$key];
        if (isset($entry['active']) && $entry['active'] === false) {
            http_response_code(403);
            echo json_encode(['valid' => false, 'error' => 'Key VIP đã bị thu hồi.']);
            exit;
        }
        if (!empty($entry['expiresAt']) && strtotime((string)$entry['expiresAt']) <= time()) {
            http_response_code(403);
            echo json_encode(['valid' => false, 'error' => 'Key VIP đã hết hạn.']);
            exit;
        }
        echo json_encode([
            'valid' => true,
            'plan' => 'vip',
            'expiresAt' => $entry['expiresAt'] ?? null
        ]);
        exit;
    }
}

echo json_encode([
    'valid' => true,
    'plan' => 'vip',
    'expiresAt' => null
]);
