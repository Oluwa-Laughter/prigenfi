"""Run every Slither detector and fail on findings outside documented timestamp policy."""
import json
import os
from pathlib import Path
import subprocess

report_dir = Path('.local/security')
report_dir.mkdir(parents=True, exist_ok=True)
summary = []
TARGETS = {
    'AgentVault': 'contracts/src/AgentVault.sol',
    'VaultFactory': 'contracts/src/VaultFactory.sol',
    'MockUSD': 'contracts/src/MockUSD.sol',
    'AgentSafetyPolicy': 'contracts/src/AgentSafetyPolicy.sol',
    'PrigenAccountPrototype': 'contracts/src/accounts/PrigenAccountPrototype.sol',
    'SessionCallExecutor': 'contracts/src/accounts/SessionCallExecutor.sol',
    'PrigenAgileAccountPrototype': 'contracts/src/accounts/PrigenAgileAccountPrototype.sol',
    'PrigenAccountPolicyHook': 'contracts/src/accounts/PrigenAccountPolicyHook.sol',
    'PrigenRecoverableAccountPrototype': 'contracts/src/accounts/PrigenRecoverableAccountPrototype.sol',
    'PrigenAccountFactory': 'contracts/src/accounts/PrigenAccountFactory.sol',
    'ConfidentialVaultDepositExecutor': 'contracts/src/accounts/ConfidentialVaultDepositExecutor.sol',
}
TIMESTAMP_TRIAGED = {
    'contracts/src/AgentVault.sol',
    # Upgrade timelock: schedule/execute windows compare block.timestamp by design.
    'contracts/src/AgentSafetyPolicy.sol',
    'contracts/src/accounts/SessionCallExecutor.sol',
    'contracts/src/accounts/PrigenRecoverableAccountPrototype.sol',
    'contracts/src/accounts/ConfidentialVaultDepositExecutor.sol',
}
HOOK = 'contracts/src/accounts/PrigenAccountPolicyHook.sol'
POLICY = 'contracts/src/AgentSafetyPolicy.sol'
FACTORY = 'contracts/src/accounts/PrigenAccountFactory.sol'
DEPOSIT = 'contracts/src/accounts/ConfidentialVaultDepositExecutor.sol'
SOLC = os.environ.get('PRIGENFI_SLITHER_SOLC', '.venv/bin/solc')


def is_triaged(finding):
    files = {element['source_mapping']['filename_relative'] for element in finding['elements']}
    # Expiry windows and UTC budgets intentionally compare block.timestamp.
    if finding['check'] == 'timestamp' and finding['impact'] == 'Low':
        return files <= TIMESTAMP_TRIAGED
    # OpenZeppelin's Account reaches this override through virtual dispatch
    # (proven by the owner-signature Foundry test); Slither misses that edge.
    if finding['check'] == 'dead-code' and finding['impact'] == 'Informational':
        return files == {'contracts/src/accounts/PrigenAccountPrototype.sol'} and \
            'PrigenAccountPrototype._rawSignatureValidation(bytes32,bytes)' in finding['description']
    description = finding['description']
    first_line = description.splitlines()[0]
    # Bounded loops (3 isModuleInstalled reads, 4 gas-capped probes) over the account and the target.
    if finding['check'] == 'calls-loop' and finding['impact'] == 'Low':
        return files == {HOOK} and 'PrigenAccountPolicyHook._isModule(address,address)' in first_line
    # The module-type probe uses assembly only to cap return data at 32 bytes (no return bomb).
    # AgentSafetyPolicy._safety() is the ERC-7201 namespaced storage pointer (one slot assignment).
    if finding['check'] == 'assembly' and finding['impact'] == 'Informational':
        return (files == {HOOK} and 'PrigenAccountPolicyHook._probeModuleType(address,uint256)' in first_line) or \
            (files == {POLICY} and first_line.startswith('AgentSafetyPolicy._safety() '))
    # CREATE2 runs the account constructor (hook onInstall) before the creation event; nothing to re-enter.
    if finding['check'] == 'reentrancy-events' and finding['impact'] == 'Low':
        return files == {FACTORY} and 'PrigenAccountFactory.createAccount(' in first_line
    if finding['check'] == 'too-many-digits' and finding['impact'] == 'Informational':
        return files == {FACTORY} and 'PrigenAccountFactory._initCode(' in first_line
    # Intentional floor: the budget period start is aligned to whole periods.
    if finding['check'] == 'divide-before-multiply' and finding['impact'] == 'Medium':
        return files == {DEPOSIT} and 'ConfidentialVaultDepositExecutor._clampToBudget(' in first_line
    # The only "external calls" are FHE library calls into the Zama FHEVM executor/ACL protocol
    # contracts; executeJoin is nonReentrant and the account call happens after all state writes.
    if finding['check'] == 'reentrancy-no-eth' and finding['impact'] == 'Medium':
        if files != {DEPOSIT} or 'ConfidentialVaultDepositExecutor._clampToBudget(' not in first_line:
            return False
        calls = description.split('External calls:')[1].split('State variables written')[0]
        return all(line.strip().startswith('-') and 'FHE.' in line for line in calls.strip().splitlines())
    # FHE.allow*/allowTransient return their input handle; executeFromExecutor results are unused by design.
    if finding['check'] == 'unused-return' and finding['impact'] == 'Medium':
        return files == {DEPOSIT} and any(
            marker in first_line for marker in ['by FHE.allow(', 'by FHE.allowThis(', 'by FHE.allowTransient(',
                                                'by IERC7579Execution(account).executeFromExecutor(']
        )
    return False


for name, path in TARGETS.items():
    report = report_dir / f'{name}.json'
    report.unlink(missing_ok=True)
    process = subprocess.run([
        '.venv/bin/slither', path,
        '--compile-force-framework', 'solc', '--solc', SOLC,
        '--solc-remaps', '@openzeppelin/contracts/=node_modules/@openzeppelin/contracts/ '
        '@openzeppelin/contracts-upgradeable/=node_modules/@openzeppelin/contracts-upgradeable/ '
        '@fhevm/solidity/=node_modules/@fhevm/solidity/ encrypted-types/=node_modules/encrypted-types/',
        '--filter-paths', 'node_modules', '--json', str(report),
    ], env={**os.environ, 'SOLC_VERSION': '0.8.30'}, capture_output=True, text=True)
    log = process.stdout + process.stderr
    (report_dir / f'{name}.log').write_text(log)
    if not report.exists() or any(marker in log for marker in ['Failed to resolved', 'Missing inheritance', 'Traceback']):
        raise SystemExit(f'{name}: incomplete analysis; inspect {report_dir}')
    data = json.loads(report.read_text())
    if not data.get('success'):
        raise SystemExit(f'{name}: analyzer failure')
    findings = data.get('results', {}).get('detectors', [])
    for finding in findings:
        if not is_triaged(finding):
            print(finding['description'])
            raise SystemExit(f'{name}: untriaged security finding')
    summary.append({'target': name, 'detectors': 102, 'findings': len(findings), 'triage': 'documented-in-is_triaged'})
print(json.dumps(summary, indent=2))
(report_dir / 'summary.json').write_text(json.dumps(summary, indent=2) + '\n')
