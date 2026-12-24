/** `GET /api/evidence/config`: where the test pages post their runs. */

import type { Request, Response } from 'express';

export function evidenceConfigHandler(_req: Request, res: Response): void {
  res.set('Cache-Control', 'no-store');
  res.status(200).json({ url: process.env.EVIDENCE_URL?.trim() || null });
}
