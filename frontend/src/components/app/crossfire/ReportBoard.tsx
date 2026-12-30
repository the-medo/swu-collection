import { useState } from 'react';
import { MotionConfig } from 'motion/react';
import { BoardReviewPanel } from './BoardReviewPanel.tsx';
import { useCardList } from '@/api/lists/useCardList.ts';
import { parseSavedView } from '../../../../../play/view/saved-view.ts';
import type { ProblemReportDetail } from '../../../../../shared/types/crossfire-reports.ts';
import { GameCatalog } from './gameCatalog.ts';
import { BoardPosition } from './BoardPosition.tsx';
import './board.css';

export default function ReportBoard({ report }: { report: ProblemReportDetail }) {
  const [logOpen, setLogOpen] = useState(false);
  const { data: catalog } = useCardList();
  const parsed = parseSavedView(report.snapshot?.view);
  return (
    <MotionConfig reducedMotion="user">
      <GameCatalog.Provider value={catalog?.cards}>
        <div className="cf-game" data-testid="crossfire-report">
          <div className="cf-board cf-review-board">
            <BoardReviewPanel
              title="Bug report"
              backLabel="Back to Crossfire"
              logOpen={logOpen}
              toggleLog={parsed.success ? () => setLogOpen(!logOpen) : undefined}
            >
              <details open className="overflow-auto [overflow-wrap:anywhere]">
                <summary className="cursor-pointer font-semibold">
                  {report.label || 'Game problem'} ·{' '}
                  {report.status === 'resolved' ? 'Resolved' : 'Open'}
                </summary>
                <p className="whitespace-pre-wrap break-words my-2">{report.description}</p>
                <p className="text-xs text-slate-400">
                  {new Date(report.createdAt).toLocaleString()} · Saved position from the reporter’s
                  perspective
                </p>
              </details>
            </BoardReviewPanel>
            {parsed.success ? (
              <BoardPosition
                view={parsed.data}
                seat={report.snapshot?.seat ?? undefined}
                pending={false}
                readOnly
                readOnlyLabel="Saved position"
                logOpen={logOpen}
                closeLog={() => setLogOpen(false)}
              />
            ) : (
              <p className="cf-board-unavailable p-6" role="status">
                {report.snapshot
                  ? 'This saved board uses an older display format. The report and server snapshot are retained for investigation.'
                  : 'This older report has no independent snapshot.'}
              </p>
            )}
          </div>
        </div>
      </GameCatalog.Provider>
    </MotionConfig>
  );
}
