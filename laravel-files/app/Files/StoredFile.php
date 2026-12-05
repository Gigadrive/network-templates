<?php

namespace App\Files;

use Carbon\CarbonImmutable;
use Illuminate\Support\Str;

/**
 * One object in the bucket, as the app names it.
 *
 * The key carries everything the app needs, so the bucket listing is the whole file list and no
 * database is involved: `20261212T1530Z/k7qm4ztb2xv1/quarterly-report.pdf` is a file called
 * `quarterly-report.pdf` that the clean-up deletes after 12 December 2026, 15:30 UTC. Because the
 * expiry comes first, keys sort by expiry in the bucket too.
 */
final readonly class StoredFile
{
    /** Matches the keys this app writes. Other objects in the bucket are left alone. */
    public const KEY_PATTERN = '#^(?<stamp>\d{8}T\d{4}Z)/(?<id>[a-z0-9]{12})/(?<name>[A-Za-z0-9._-]{1,120})$#';

    private const STAMP_FORMAT = 'Ymd\THi\Z';

    public function __construct(
        public string $key,
        public string $stamp,
        public string $id,
        public string $name,
        public CarbonImmutable $expiresAt,
        public ?string $objectId = null,
        public int $size = 0,
        public ?CarbonImmutable $uploadedAt = null,
    ) {}

    /** A new key for a file called `$originalName` that expires after `$retentionDays`. */
    public static function create(string $originalName, int $retentionDays, CarbonImmutable $now): self
    {
        $expiresAt = $now->utc()->addDays($retentionDays)->startOfMinute();
        $stamp = $expiresAt->format(self::STAMP_FORMAT);
        $id = Str::lower(Str::random(12));
        $name = self::cleanName($originalName);

        return new self("{$stamp}/{$id}/{$name}", $stamp, $id, $name, $expiresAt);
    }

    /** Parses a key the app wrote, or returns null for any other key. */
    public static function fromKey(string $key): ?self
    {
        return self::parse($key);
    }

    /** Reads one item of the API's object listing, or returns null for a key the app did not write. */
    public static function fromObject(array $object): ?self
    {
        $uploadedAt = $object['uploadedAt'] ?? $object['createdAt'] ?? null;

        return self::parse(
            (string) ($object['key'] ?? ''),
            isset($object['id']) ? (string) $object['id'] : null,
            (int) ($object['contentLength'] ?? 0),
            is_string($uploadedAt) ? CarbonImmutable::parse($uploadedAt)->utc() : null,
        );
    }

    private static function parse(string $key, ?string $objectId = null, int $size = 0, ?CarbonImmutable $uploadedAt = null): ?self
    {
        if (! preg_match(self::KEY_PATTERN, $key, $parts)) {
            return null;
        }

        $expiresAt = CarbonImmutable::createFromFormat(self::STAMP_FORMAT, $parts['stamp'], 'UTC');
        if (! $expiresAt) {
            return null;
        }

        return new self($key, $parts['stamp'], $parts['id'], $parts['name'], $expiresAt, $objectId, $size, $uploadedAt);
    }

    public function isExpired(CarbonImmutable $now): bool
    {
        return $this->expiresAt->lessThanOrEqualTo($now);
    }

    /** Route parameters for the download link: the three parts of the key. */
    public function routeParameters(): array
    {
        return ['stamp' => $this->stamp, 'id' => $this->id, 'name' => $this->name];
    }

    /** 1536 becomes "1.5 KB". */
    public static function humanSize(int $bytes): string
    {
        $units = ['B', 'KB', 'MB', 'GB', 'TB'];
        $size = (float) $bytes;
        $unit = 0;
        while ($size >= 1024 && $unit < count($units) - 1) {
            $size /= 1024;
            $unit++;
        }

        return $unit === 0 ? "{$bytes} B" : rtrim(rtrim(number_format($size, 1), '0'), '.').' '.$units[$unit];
    }

    /**
     * Keeps a file name readable but safe in a key and a URL path: letters, digits, dots, hyphens
     * and underscores, at most 120 characters, extension kept.
     */
    private static function cleanName(string $originalName): string
    {
        $name = Str::ascii(basename(str_replace('\\', '/', $originalName)));
        $name = preg_replace('/[^A-Za-z0-9._-]+/', '-', $name) ?? '';
        $name = preg_replace(['/-{2,}/', '/-?\\.-?/'], ['-', '.'], $name) ?? '';
        $name = trim($name, '-.');

        if (strlen($name) > 120) {
            $extension = pathinfo($name, PATHINFO_EXTENSION);
            $keep = $extension !== '' && strlen($extension) <= 10 ? '.'.$extension : '';
            $name = rtrim(substr($name, 0, 120 - strlen($keep)), '-.').$keep;
        }

        return $name === '' ? 'file' : $name;
    }
}
