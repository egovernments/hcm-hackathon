# Dastak: SMC campaign configuration in HCM

How the SMC campaign is actually configured in the sandbox HCM (tenant kb), as reported by Tahera on 22 Dec 2026. Where this differs from smc-scenarios.md or the build plan, this file reflects what the app allows.

## Campaign

| Setting | Value | Status |
| --- | --- | --- |
| Campaign name | Dastak_Dec_2026 | Configured |
| Campaign type | SMC (seasonal malaria chemoprevention) | Configured |
| Delivery type | DOT 1: the worker watches dose 1; the caregiver gives days 2 and 3 at home | Configured |
| Cycle dates | 22 to 27 December 2026 | Configured |

The MVP covers one delivery visit per household: dose 1 watched by the worker, days 2 and 3 given at home by the caregiver. No return visits, no cycle 2, no stock tracking.

## Resources (products)

| Resource | Age band |
| --- | --- |
| SPAQ 1 | 3 to 11 months |
| SPAQ 2 | 12 to 59 months |

Only SPAQ 1 and SPAQ 2 are configured. Children outside 3 to 59 months are registered with no delivery due.

## Delivery checklist

The SMC campaign has no delivery checklist in HCM (confirmed 22 Dec). "Dose watched", "health talk given" and the other planned items do not exist as HCM fields. Dastak checks them only as SOP steps in its own record.

## Outcomes and reasons

| Outcome | Configured in HCM | Comment field | What Dastak keeps in its own record |
| --- | --- | --- | --- |
| Referral | Reasons: child sick, child vomiting, allergic reaction | None | "Caregiver declined to go" |
| Unable to Deliver | Reasons: refused, absent | None | The refusal reason; the name of the adult who received the doses when the head is away |
| Redose | Removed | n/a | Nothing written to HCM; the vomiting message stays an SOP message |
| Closed household | Enabled, no reasons | n/a | The spoken skip reason |

## Data only Dastak holds

HCM has no field for the refusal reason, the recipient's name, the skip reason or the SOP check. Dastak keeps them in its own record, which must survive a redeploy.
