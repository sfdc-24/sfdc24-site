#!/usr/bin/env python3
"""Project sanitized evidence into the public Ops delivery snapshot, without network.

GitHub export: {schema_version: 1, items: [{id, source, head_sha, state,
observed_at, required_checks: [name], checks: [{name, head_sha, status,
conclusion, observed_at}]}]}. State is open, merged or closed. Check status is
queued, in_progress, waiting, requested, pending or completed. Noncompleted
checks require a null conclusion. Timestamps name evidence events, not polls.

OKF export: {schema_version: 1, items: [{id, observed_at, source, evidence,
...explicit public item fields}]}. Existing items accept partial overrides;
new items need every public field. Production requires an explicit OKF
stage=production, status=verified and a recorded production period. GitHub
can never create production evidence. Historical verified receipts are
immune to GitHub updates. No input text is fetched or inferred by this tool.

python tools/ops_delivery.py --previous data/ops-delivery.json \
  --github-export github.json --okf-export okf.json --out candidate.json
python tools/ops_delivery.py --validate candidate.json
"""
from __future__ import annotations

import argparse
import copy
import json
import os
import re
import sys
import tempfile
import unicodedata
from datetime import datetime, timedelta, timezone
from pathlib import Path
from urllib.parse import quote, unquote, unquote_plus

STAGES = {'backlog', 'dev', 'staging', 'test', 'production'}
STATUSES = {'recorded', 'blocked', 'pending', 'verified'}
TEXT_LIMITS = {'id': 80, 'title': 180, 'project': 80, 'owner': 100,
               'assignment': 120, 'next': 400, 'evidence': 400}
ITEM_KEYS = set(TEXT_LIMITS) | {'stage', 'status', 'observed_at', 'source', 'periods'}
CHECK_CONCLUSIONS = {'success', 'failure', 'cancelled', 'timed_out', 'neutral',
                     'skipped', 'action_required', 'stale', 'startup_failure'}
SHA = re.compile(r'^[0-9a-f]{40}$')
STAMP = re.compile(r'^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$')
SECRET = re.compile(r'(?:gh[pousr]_|github_pat_|sk-[A-Za-z0-9]|xox[baprs]-|-----BEGIN |Bearer\s+)', re.I)
MAX_INPUT_BYTES = 1_000_000
MAX_OUTPUT_BYTES = 200_000


class InvalidEvidence(ValueError):
    """A fixed diagnostic: never echo untrusted source content into logs."""


def require(condition, message):
    if not condition:
        raise InvalidEvidence(message)


def instant(value):
    require(isinstance(value, str) and bool(STAMP.fullmatch(value)), 'invalid UTC timestamp')
    try:
        return datetime.strptime(value, '%Y-%m-%dT%H:%M:%SZ').replace(tzinfo=timezone.utc)
    except ValueError:
        raise InvalidEvidence('invalid calendar timestamp') from None


def public_text(value, limit):
    require(isinstance(value, str) and bool(value.strip()) and len(value) <= limit,
            'invalid public text field')
    require(not SECRET.search(value) and not any(ord(c) < 32 for c in value),
            'unsafe public text field')
    cleaned = _scrub_text(value).strip()
    require(bool(cleaned) and len(cleaned) <= limit, 'invalid public text field')
    return cleaned


def _reject_encoded_secrets(value):
    """Refuse a source that hides a credential in percent-encoding or a plus.

    The diagnostic never includes the value. The loop is bounded.
    """
    decoded = value
    for _ in range(8):
        require(not SECRET.search(decoded), 'unapproved public source')
        try:
            next_value = unquote_plus(decoded, errors='strict')
        except UnicodeError:
            raise InvalidEvidence('invalid public source encoding') from None
        if next_value == decoded:
            return
        decoded = next_value
    raise InvalidEvidence('public source encoding exceeds limit')


def public_source(value):
    """Canonical allowlisted URL, or an error. Nothing else is a public source."""
    require(isinstance(value, str), 'invalid public source')
    _reject_encoded_secrets(value)
    link = allowed_public_link(value)
    require(bool(link), 'unapproved public source')
    return link


_CONF_LABEL = re.compile(r'conference(?: #([1-9][0-9]*))?\Z')
_LINKISH = re.compile(
    r'(?<![A-Za-z0-9])(?:(?:https?|javascript|data|vbscript):|//)[^\s<>"\']*', re.I)
_SCHEME = re.compile(r'^([A-Za-z][A-Za-z0-9+.-]*):(.*)$', re.DOTALL)
_BAD_PERCENT = re.compile(r'%(?![0-9A-Fa-f]{2})')
_URL_LIKE = re.compile(r'^(?:[A-Za-z][A-Za-z0-9+.-]*:)?//|^[A-Za-z][A-Za-z0-9+.-]*:')
_ALLOWED_REPOS = {'sfdc24-site': 'sfdc24-site', 'blackboard': 'Blackboard'}
_TRAIL = '.,);:]'


def _percent_decode(text):
    """UTF-8 percent-decode, repeating while the text changes. None if it fails.

    One extra pass turns ``%252e`` and ``%252f`` into the characters the path
    comparison has to see. A dangling ``%`` or illegal UTF-8 fails closed.
    """
    for _ in range(8):
        if _BAD_PERCENT.search(text):
            return None
        try:
            decoded = unquote(text, errors='strict')
        except UnicodeError:
            return None
        if decoded == text:
            return text
        text = decoded
    return None


def _idna_host(host):
    """Unicode host after IDNA mapping, lowercased. None when the name is not a host."""
    if not host or any(unicodedata.category(char) in {'Cf', 'Cc'} for char in host):
        return None
    if any(char in host for char in '/\\@ \t#?:'):
        return None
    try:
        decoded = host.encode('idna').decode('idna')
    except UnicodeError:
        return None
    return decoded.lower()


def _encode_segment(segment):
    return quote(segment, safe='-._~')


def allowed_public_link(value):
    """Canonical https URL for an allowlisted repository, or None.

    Kept only when, after this canonicalization, the scheme is https, the host
    is exactly ``github.com``, and the first two path segments are
    ``sfdc-24/sfdc24-site`` or ``sfdc-24/blackboard`` (the Blackboard
    repository, compared case-insensitively):

    percent-decode the host and the path, IDNA-decode the host, lowercase the
    host, drop the port and userinfo, strip one leading ``www.``, resolve
    ``.`` and ``..``, collapse repeated slashes, lowercase the first two path
    segments, and strip one trailing ``.git``. Anything that does not parse
    is not allowed. The returned spelling has no userinfo, port, query, or
    fragment.
    """
    if not isinstance(value, str):
        return None
    text = value.strip().replace('\\', '/')
    if not text or any(ord(char) < 32 for char in text):
        return None
    match = _SCHEME.match(text)
    if not match:
        return None
    scheme, rest = match.group(1).lower(), match.group(2)
    if not rest.startswith('//'):
        return None
    rest = rest[2:]
    for separator in ('?', '#'):
        cut = rest.find(separator)
        if cut != -1:
            rest = rest[:cut]
    slash = rest.find('/')
    authority, path = (rest, '') if slash == -1 else (rest[:slash], rest[slash:])
    if '@' in authority:
        authority = authority.rsplit('@', 1)[1]
    if not authority or authority.startswith('['):
        return None
    if ':' in authority:
        host, port = authority.rsplit(':', 1)
        if port and not port.isdigit():
            return None
    else:
        host = authority
    host = _percent_decode(host)
    if not host:
        return None
    host = _idna_host(host)
    if not host:
        return None
    if host.startswith('www.'):
        host = host[4:]
    if scheme != 'https' or host != 'github.com':
        return None
    path = _percent_decode(path)
    if path is None:
        return None
    resolved = []
    for segment in path.replace('\\', '/').split('/'):
        if segment in {'', '.'}:
            continue
        if segment == '..':
            if resolved:
                resolved.pop()
            continue
        resolved.append(segment)
    if len(resolved) < 2:
        return None
    owner = resolved[0].lower()
    repo = resolved[1].lower()
    if repo.endswith('.git'):
        repo = repo[:-4]
    canon = _ALLOWED_REPOS.get(repo)
    if owner != 'sfdc-24' or not canon:
        return None
    link = 'https://github.com/sfdc-24/' + canon
    for segment in resolved[2:]:
        link += '/' + _encode_segment(segment)
    return link


def _scrub_text(value):
    """Drop every URL that is not an allowlisted link. Keep the words around it."""
    def repl(match):
        found = match.group(0)
        core = found.rstrip(_TRAIL)
        trail = found[len(core):]
        link = allowed_public_link(core) if core else None
        if link:
            return link + trail
        return ''.join(char for char in trail if char not in '()[]')

    text = _LINKISH.sub(repl, value)
    text = re.sub(r'[ \t]{2,}', ' ', text)
    return re.sub(r' +([.,);:])', r'\1', text)


def publish_source(value):
    """Link field stored in a public snapshot.

    An allowlisted repository is the canonical https URL. A conference label
    that is already plain text stays plain text. Any other URL is not a link:
    surrounding words remain, and a field that is only a disallowed URL becomes
    the plain word ``unlinked``.
    """
    require(isinstance(value, str), 'invalid public source')
    text = value.strip()
    require(bool(text) and not any(ord(char) < 32 for char in text), 'invalid public source')
    if _CONF_LABEL.fullmatch(text):
        return text
    _reject_encoded_secrets(text)
    link = allowed_public_link(text)
    if link:
        return link
    if _URL_LIKE.match(text) or _LINKISH.search(text):
        plain = _scrub_text(text).strip()
        if plain and not _URL_LIKE.match(plain) and not _LINKISH.search(plain) and len(plain) <= 400:
            return plain
        return 'unlinked'
    require(len(text) <= 400, 'invalid public source')
    return text


def scrub_unlisted_urls(value):
    """Remove disallowed URLs from every string. Allowlisted links stay canonical."""
    if isinstance(value, str):
        return _scrub_text(value)
    if isinstance(value, list):
        return [scrub_unlisted_urls(item) for item in value]
    if isinstance(value, dict):
        return {key: scrub_unlisted_urls(item) for key, item in value.items()}
    return value


def pull_identity(value):
    """(repo, number) for a pull URL or a conference label. None when unbound."""
    if not isinstance(value, str):
        return None
    match = re.fullmatch(r'https://github\.com/sfdc-24/([A-Za-z0-9_.-]+)/pull/([1-9][0-9]*)', value)
    if match:
        return match.group(1), match.group(2)
    match = re.fullmatch(r'conference #([1-9][0-9]*)', value)
    if match:
        return 'conference', match.group(1)
    return None


def clean_item(raw, ceiling):
    require(isinstance(raw, dict), 'invalid delivery item')
    item = {key: public_text(raw.get(key), limit) for key, limit in TEXT_LIMITS.items()}
    require(isinstance(raw.get('stage'), str) and isinstance(raw.get('status'), str)
            and raw['stage'] in STAGES and raw['status'] in STATUSES,
            'invalid delivery stage or status')
    stamp = instant(raw.get('observed_at'))
    require(stamp <= ceiling, 'item observed after snapshot')
    item.update(stage=raw['stage'], status=raw['status'], observed_at=raw['observed_at'],
                source=publish_source(raw.get('source')))
    periods = raw.get('periods')
    require(isinstance(periods, list) and len(periods) <= 20, 'invalid delivery periods')
    item['periods'] = []
    for period in periods:
        require(isinstance(period, dict) and isinstance(period.get('stage'), str)
                and period['stage'] in STAGES and isinstance(period.get('kind'), str)
                and period['kind'] in {'actual', 'planned'}, 'invalid period kind or stage')
        start, end = instant(period.get('start')), instant(period.get('end'))
        require(start <= end and (period['kind'] != 'actual' or end <= stamp),
                'invalid period chronology')
        item['periods'].append({key: period[key] for key in ('stage', 'kind', 'start', 'end')})
    return item


def validate(raw, now=None):
    now = now or datetime.now(timezone.utc)
    require(isinstance(raw, dict) and type(raw.get('schema_version')) is int
            and raw['schema_version'] == 1, 'invalid snapshot schema')
    stamp = instant(raw.get('observed_at'))
    require(stamp <= now + timedelta(seconds=60), 'future snapshot')
    rows = raw.get('items')
    require(isinstance(rows, list) and len(rows) <= 100, 'invalid snapshot items')
    items = [clean_item(row, stamp) for row in rows]
    require(len({row['id'] for row in items}) == len(items), 'duplicate item ID')
    return scrub_unlisted_urls(
        {'schema_version': 1, 'observed_at': raw['observed_at'], 'items': items})


def export_rows(raw):
    if raw is None:
        return []
    require(isinstance(raw, dict) and type(raw.get('schema_version')) is int
            and raw['schema_version'] == 1, 'invalid evidence export schema')
    rows = raw.get('items')
    require(isinstance(rows, list) and len(rows) <= 100, 'invalid evidence export items')
    ids = []
    for row in rows:
        require(isinstance(row, dict), 'invalid evidence export row')
        ids.append(public_text(row.get('id'), 80))
    require(len(set(ids)) == len(ids), 'duplicate evidence item ID')
    return rows


def github_item(previous, raw, ceiling):
    require(raw['id'] == previous['id'], 'GitHub item identity mismatch')
    source = public_source(raw.get('source'))
    require(bool(re.fullmatch(r'https://github\.com/sfdc-24/[A-Za-z0-9_.-]+/pull/[1-9][0-9]*', source)),
            'GitHub source must name a public pull request')
    # Bind an existing PR row to its PR. A conference label binds the same number.
    # Curated non-PR links may become PR links.
    previous_pull = pull_identity(previous.get('source'))
    if previous_pull:
        require(pull_identity(source) == previous_pull, 'GitHub pull request binding changed')
    head = raw.get('head_sha')
    require(isinstance(head, str) and bool(SHA.fullmatch(head)), 'invalid GitHub head SHA')
    require(isinstance(raw.get('state'), str) and raw['state'] in {'open', 'merged', 'closed'}, 'invalid GitHub PR state')
    stamp = instant(raw.get('observed_at'))
    require(stamp <= ceiling, 'future GitHub evidence')
    required = raw.get('required_checks')
    require(isinstance(required, list) and len(required) <= 100, 'invalid required checks')
    for name in required:
        public_text(name, 160)
    require(len(set(required)) == len(required), 'duplicate required check')
    checks = raw.get('checks')
    require(isinstance(checks, list) and len(checks) <= 300, 'invalid GitHub checks')
    current = {}
    for check in checks:
        require(isinstance(check, dict), 'invalid GitHub check')
        name = public_text(check.get('name'), 160)
        sha = check.get('head_sha')
        require(isinstance(sha, str) and bool(SHA.fullmatch(sha)), 'invalid check head SHA')
        status, conclusion = check.get('status'), check.get('conclusion')
        require(isinstance(status, str) and status in
                {'queued', 'in_progress', 'waiting', 'requested', 'pending', 'completed'}, 'invalid check status')
        require((status == 'completed' and isinstance(conclusion, str) and conclusion in CHECK_CONCLUSIONS)
                or (status != 'completed' and conclusion is None), 'invalid check conclusion')
        checked = instant(check.get('observed_at'))
        require(checked <= ceiling, 'future check evidence')
        if sha == head:
            current.setdefault(name, []).append({key: check[key] for key in
                                                 ('name', 'head_sha', 'status', 'conclusion', 'observed_at')})
            stamp = max(stamp, checked)
    # Validate source records even for historical rows, but never overwrite a receipt.
    if previous['stage'] == 'production' and previous['status'] == 'verified':
        return copy.deepcopy(previous)
    # A manual/runtime observation may legitimately be newer than PR metadata.
    # Old GitHub evidence cannot supersede it, but need not block other items.
    prior_automatic = re.match(r'PR at ([0-9a-f]{40})\. ', previous['evidence'])
    older_head_change = (stamp < instant(previous['observed_at']) and prior_automatic
                         and prior_automatic.group(1) != head)
    if stamp < instant(previous['observed_at']) and not older_head_change:
        return copy.deepcopy(previous)
    if raw['state'] == 'merged':
        stage, status, detail = 'staging', 'pending', 'Source merged; staging and production unverified.'
        next_action = 'Provide deployed identity, then receiver-side verification and human acceptance.'
    elif raw['state'] == 'closed':
        stage, status, detail = previous['stage'], 'blocked', 'PR closed without merge; delivery not established.'
        next_action = 'The owner must replan this work or explicitly close the lane.'
    elif current:
        stage = 'test'
        relevant = [check for name in required for check in current.get(name, [])]
        failed = any(check['status'] == 'completed' and check['conclusion'] in
                     {'failure', 'cancelled', 'timed_out', 'action_required', 'stale', 'startup_failure'}
                     for group in current.values() for check in group)
        green = bool(required) and all(name in current for name in required) and all(
            check['status'] == 'completed' and check['conclusion'] == 'success' for check in relevant)
        status = 'blocked' if failed else 'recorded' if green else 'pending'
        detail = ('Exact-head checks failed; delivery unverified.' if failed else
                  'Required exact-head checks passed; deployment unverified.' if green else
                  'Exact-head checks incomplete; deployment unverified.')
        next_action = ('Repair the exact-head CI finding, then obtain independent review.' if failed else
                       'Obtain exact-head independent review, then read back the deployed identity.' if green else
                       'Finish the exact-head checks before independent review and deployment.')
    else:
        stage, status, detail = 'dev', 'pending', 'No checks for this head; deployment unverified.'
        next_action = 'Finish the exact-head checks before independent review and deployment.'
    item = copy.deepcopy(previous)
    item.update(source=publish_source(source), stage=stage, status=status, next=next_action,
                evidence='PR at ' + head + '. ' + detail,
                observed_at=stamp.strftime('%Y-%m-%dT%H:%M:%SZ'))
    if older_head_change:
        # A reset to an older commit still invalidates the prior head's CI.
        # Retain historical intervals/time without claiming a newly timed event.
        item['observed_at'] = previous['observed_at']
        item['evidence'] += ' Head changed; prior evidence time retained, not new activity.'
    # Repeated fetches of the same effective evidence cannot freshen a row.
    comparable = lambda row: {key: value for key, value in row.items() if key != 'observed_at'}
    if comparable(item) == comparable(previous):
        item['observed_at'] = previous['observed_at']
    return item


def project(previous, github_export=None, okf_export=None, now=None):
    now = now or datetime.now(timezone.utc)
    baseline = validate(previous, now)
    rows = {item['id']: copy.deepcopy(item) for item in baseline['items']}
    ceiling = now + timedelta(seconds=60)
    for raw in export_rows(github_export):
        require(raw['id'] in rows, 'GitHub item absent from curated roster')
        rows[raw['id']] = github_item(rows[raw['id']], raw, ceiling)
    for raw in export_rows(okf_export):
        previous_row = rows.get(raw['id'])
        stamp = instant(raw.get('observed_at'))
        require(stamp <= ceiling, 'future OKF evidence')
        publish_source(raw.get('source'))
        public_text(raw.get('evidence'), 400)
        if previous_row:
            require(stamp >= instant(previous_row['observed_at']), 'backdated OKF evidence')
        combined = dict(previous_row or {})
        combined.update({key: value for key, value in raw.items() if key in ITEM_KEYS})
        clean = clean_item(combined, ceiling)
        if previous_row and previous_row['stage'] == 'production' and previous_row['status'] == 'verified':
            require(all(clean[key] == previous_row[key] for key in ITEM_KEYS - {'observed_at'}),
                    'historical receipt is immutable; use a new work item')
        if clean['stage'] == 'production' and not (previous_row and previous_row['stage'] == 'production'
                                                  and previous_row['status'] == 'verified'):
            require(raw.get('stage') == 'production' and raw.get('status') == 'verified'
                    and 'periods' in raw and any(p['stage'] == 'production' and p['kind'] == 'actual'
                                                for p in clean['periods']), 'production requires explicit OKF receipt')
        if previous_row and all(clean[key] == previous_row[key] for key in ITEM_KEYS - {'observed_at'}):
            clean['observed_at'] = previous_row['observed_at']
        rows[raw['id']] = clean
    # Existing order is curated. Newly introduced OKF rows have a stable ID order.
    ids = [item['id'] for item in baseline['items']]
    ids.extend(sorted(set(rows) - set(ids)))
    items = [rows[key] for key in ids]
    stamp = max([instant(baseline['observed_at'])] + [instant(item['observed_at']) for item in items])
    result = validate({'schema_version': 1, 'observed_at': stamp.strftime('%Y-%m-%dT%H:%M:%SZ'), 'items': items}, now)
    require(len(dumps(result).encode('utf-8')) <= MAX_OUTPUT_BYTES, 'public snapshot too large')
    return result


def dumps(value):
    return json.dumps(value, ensure_ascii=False, indent=2) + '\n'


def unique_object(pairs):
    result = {}
    for key, value in pairs:
        require(key not in result, 'duplicate JSON key')
        result[key] = value
    return result


def load(path):
    raw = Path(path).read_bytes()
    require(len(raw) <= MAX_INPUT_BYTES, 'input too large')
    try:
        return json.loads(raw.decode('utf-8'), object_pairs_hook=unique_object,
                          parse_constant=lambda _: (_ for _ in ()).throw(InvalidEvidence('nonfinite JSON value')))
    except (UnicodeError, json.JSONDecodeError):
        raise InvalidEvidence('invalid JSON input') from None


def atomic_write(path, snapshot, now=None, previous_path=None):
    path = Path(path)
    if path.exists():
        existing_raw = load(path)
        existing = validate(existing_raw, now)
        require(instant(snapshot['observed_at']) >= instant(existing['observed_at']), 'output would regress')
        old_rows = {row['id']: row for row in existing['items']}
        for row in snapshot['items']:
            require(row['id'] not in old_rows or instant(row['observed_at']) >= instant(old_rows[row['id']]['observed_at']),
                    'output item would regress')
        if snapshot == existing_raw:
            return False
    content = dumps(snapshot).encode('utf-8')
    if previous_path is not None and load(previous_path) == snapshot:
        content = Path(previous_path).read_bytes()  # preserve a clean unchanged snapshot byte for byte
    path.parent.mkdir(parents=True, exist_ok=True)
    temporary = None
    try:
        with tempfile.NamedTemporaryFile(prefix='.' + path.name + '.', suffix='.tmp', dir=path.parent, delete=False) as output:
            temporary = output.name
            output.write(content)
            output.flush()
            os.fsync(output.fileno())
        os.replace(temporary, path)
        temporary = None
    finally:
        if temporary is not None:
            os.unlink(temporary)
    return True


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--previous', type=Path)
    parser.add_argument('--github-export', type=Path)
    parser.add_argument('--okf-export', type=Path)
    parser.add_argument('--out', type=Path)
    parser.add_argument('--validate', type=Path)
    args = parser.parse_args(argv)
    if not args.validate and (not args.previous or not args.out):
        parser.error('--previous and --out are required')
    try:
        if args.validate:
            validate(load(args.validate))
            print('valid delivery snapshot')
            return 0
        now = datetime.now(timezone.utc)
        result = project(load(args.previous), load(args.github_export) if args.github_export else None,
                         load(args.okf_export) if args.okf_export else None, now)
        changed = atomic_write(args.out, result, now, args.previous)
        print('delivery snapshot written' if changed else 'delivery snapshot unchanged')
        return 0
    except (InvalidEvidence, OSError) as error:
        print(str(error) if isinstance(error, InvalidEvidence) else 'delivery file operation failed', file=sys.stderr)
        return 1


if __name__ == '__main__':
    sys.exit(main())
