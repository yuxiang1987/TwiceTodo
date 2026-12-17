import React from 'react';
import { AbsoluteFill, useCurrentFrame } from 'remotion';
import {
  accel,
  approach,
  at,
  Brand,
  clamp,
  creep,
  Cues,
  Cursor,
  db,
  ease,
  Ground,
  live,
  mix,
  Music,
  settle,
  type Cue,
} from '../../kit';
import {
  AltKeycap,
  EditorBackdrop,
  Headline,
  KbdChip,
  LiquidRing,
  LogoEyes,
  SoundEq,
  typedSlice,
  type EyeMood,
} from './components';
import { C, FONT_MONO, FONT_UI, JOINS, LOCKUP, T, useTwiceFonts } from './tokens';

export { JOINS, LOCKUP };

const TITLE_TEXT = '# 周五版本发布';
const LINE1_TEXT = '核对安装包与签名';
const LINE2_TEXT = '更新更新日志';

/** 收件箱与设置小图标（源自 src/renderer/island/index.html） */
const InboxIcon: React.FC<{ size?: number }> = ({ size = 13 }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
    <polyline points="22 12 16 12 14 15 10 15 8 12 2 12" />
    <path d="M5.45 5.11 2 12v6a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-6l-3.45-6.89A2 2 0 0 0 16.76 4H7.24a2 2 0 0 0-1.79 1.11z" />
  </svg>
);

const GearIcon: React.FC<{ size?: number }> = ({ size = 13 }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
    <circle cx="12" cy="12" r="3" />
    <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9c.26.604.852.997 1.51 1H21a2 2 0 0 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z" />
  </svg>
);

const CheckIcon: React.FC<{ size?: number; color?: string }> = ({ size = 11, color = '#07080c' }) => (
  <svg width={size} height={size} viewBox="0 0 16 16" fill="none" stroke={color} strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round">
    <polyline points="3.5 8.5 6.8 11.8 12.8 4.6" />
  </svg>
);

/** Beat 1–5 主角：黑曜石单灵动岛（敲字出票 / 暗夜日历 / 收票隐身 / 岛内收件箱） */
const IslandStage: React.FC = () => {
  const f = useCurrentFrame();
  if (f < T.orbBloom || f >= T.dueStart) return null;

  const isInbox = f >= T.inboxStart;
  const isRetracting = f >= T.retractStart && f < T.inboxStart;

  // Entrance orb bloom (f=72..92) and exit orb vanish (f=516..544)
  const pOrbDrop = approach(f, T.orbBloom, 3.5);
  const pOrbWiden = f >= T.orbBloom + 10 ? approach(f, T.orbBloom + 10, 4.5) : 0;

  const pShrink = isRetracting ? at(f, T.orbShrink, 16, ease.inOut) : 0;
  const pVanish = isRetracting ? at(f, T.orbVanish, 14, ease.in) : 0;

  const pInboxBloom = isInbox ? approach(f, T.inboxStart, 4.2) : 0;
  const pInboxExit = f >= T.dueStart - 10 ? accel(f, T.dueStart - 10, 10) : 0;

  // Smooth width expansion: 46 -> 376 -> 446 -> 46
  let capsuleW = mix(pOrbWiden, 46, 376);
  if (!isInbox && f >= T.captureStart) {
    const pWide = approach(f, T.captureStart, 5);
    capsuleW = mix(pWide, 376, 446);
  }
  if (isRetracting) {
    const pBack = at(f, T.retractStart + 6, 18, ease.inOut);
    capsuleW = mix(pBack, 446, 376);
    capsuleW = mix(pShrink, capsuleW, 46);
  }
  if (isInbox) {
    capsuleW = mix(pInboxBloom, 340, 446);
  }

  const contentOpacity = isInbox
    ? clamp((pInboxBloom - 0.15) / 0.85)
    : clamp((pOrbWiden - 0.25) / 0.6) * (1 - clamp(pShrink * 1.6));

  const ringRadius = capsuleW < 80 ? 99 : 25;
  const innerRadius = capsuleW < 80 ? 99 : 23.5;

  // Stage scale & vertical placement (phone-legible, generous 8% margin)
  const pCamCapture = f >= T.orbBloom + 12 ? settle(f, T.orbBloom + 12, 7) : 0;
  const pCamCal = !isInbox && f >= T.calStart ? settle(f, T.calStart, 6) : 0;
  const pCamCalBack = !isInbox && f >= T.calClose ? settle(f, T.calClose, 5) : 0;
  const calZoomAmt = pCamCal * (1 - pCamCalBack);
  const pCamRetract = isRetracting ? settle(f, T.retractStart, 6) : 0;

  let stageScale = mix(pCamCapture, 1.15, 1.56);
  stageScale = mix(calZoomAmt, stageScale, 1.38);
  stageScale = mix(pCamRetract, stageScale, 1.48);
  if (isInbox) {
    stageScale = mix(pInboxBloom, 1.38, 1.48) - pInboxExit * 0.12;
  }

  let stageY = mix(pCamCapture, 150, 260);
  stageY = mix(calZoomAmt, stageY, 200);
  stageY = mix(pCamRetract, stageY, 390);
  if (isInbox) {
    stageY = 205 - pInboxExit * 40;
  }

  // Orb drop/vanish local transform
  const orbY = !isInbox ? mix(pOrbDrop, -40, 0) - pVanish * 56 : 0;
  const orbScale = !isInbox ? mix(pOrbDrop, 0.35, 1) * (1 - pVanish * 0.65) : 1;
  const stageOpacity = !isInbox ? clamp(pOrbDrop * 2.5) * (1 - pVanish) : clamp(pInboxBloom * 2) * (1 - pInboxExit);

  // Subtle alive drift during holds
  const idle = live(f, { drift: 3.5, push: 0.004, roll: 0, start: T.orbBloom, seed: 7 });

  // Logo C mood
  const isTyping = !isInbox && f >= T.typeTitle && f < T.line2Check + 10;
  let mood: EyeMood = 'idle';
  if (f >= T.orbBloom && f < T.orbBloom + 24) mood = 'surprised';
  else if (isTyping) mood = 'typing';
  else if (isRetracting && f >= T.retractDone) mood = 'happy';
  else if (isInbox && f >= T.inboxDone) mood = 'happy';

  // Badge count 3 -> 4
  const badgeCount = f >= T.retractDone ? 4 : 3;
  const badgePulse =
    f >= T.retractDone && f <= T.retractDone + 16 ? Math.sin(((f - T.retractDone) / 16) * Math.PI) : 0;

  // Typing progress
  const tTitle = typedSlice(TITLE_TEXT, f, T.typeTitle, 2.8);
  const tLine1 = typedSlice(LINE1_TEXT, f, T.typeLine1, 2.8);
  const tLine2 = typedSlice(LINE2_TEXT, f, T.typeLine2, 2.8);
  const line2Checked = f >= T.line2Check;
  const caretOn = Math.floor(f / 10) % 2 === 0;

  // Receipt height animation
  const pFeed = !isInbox && f >= T.captureStart ? settle(f, T.captureStart, 5.5) : 0;
  const pRetract = isRetracting ? at(f, T.retractStart, 17, ease.inOut) : 0;
  const receiptOpen = pFeed * (1 - pRetract);

  // Calendar height animation
  const pCalOpen = !isInbox && f >= T.calOpen ? settle(f, T.calOpen, 5) : 0;
  const pCalClose = !isInbox && f >= T.calClose ? at(f, T.calClose, 14, ease.inOut) : 0;
  const calOpen = pCalOpen * (1 - pCalClose);
  const dateSelected = f >= T.calClickDate;
  const weekdaysSelected = f >= T.calClickWeekdays;
  const tagVisible = f >= T.calTagSnap;

  // Inbox interactions
  const inboxSubChecked = f >= T.inboxCheck;
  const inboxRolled = f >= T.inboxDone;
  const pRoll = inboxRolled ? approach(f, T.inboxDone, 4.5) : 0;

  const statusText = isInbox
    ? '收件箱 · 4 项待办'
    : isRetracting && f >= T.retractDone
      ? '已归档 · NO.004'
      : isTyping
        ? '正在敲字...'
        : '敲字即吐纸';

  return (
    <div
      style={{
        position: 'absolute',
        top: stageY,
        left: 0,
        right: 0,
        display: 'flex',
        justifyContent: 'center',
        transform: `translate(${idle.x}px, ${idle.y + orbY}px) scale(${stageScale * idle.scale * orbScale})`,
        transformOrigin: 'center top',
        opacity: stageOpacity,
        zIndex: 20,
      }}
    >
      <LiquidRing radius={ringRadius}>
        <div
          style={{
            width: capsuleW,
            background: C.shell,
            borderRadius: innerRadius,
            color: C.ink,
            display: 'flex',
            flexDirection: 'column',
            overflow: 'hidden',
          }}
        >
          {/* Top capsule bar (46px exact height) */}
          <div
            style={{
              height: 46,
              padding: '0 11px 0 14px',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 8,
              opacity: contentOpacity,
              flexShrink: 0,
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, minWidth: 0 }}>
              <LogoEyes mood={mood} size={23} idPrefix="island" />
              <SoundEq active={isTyping} />
              <div style={{ fontFamily: FONT_UI, fontSize: 12.5, display: 'flex', alignItems: 'center', gap: 5, whiteSpace: 'nowrap' }}>
                <span style={{ color: C.ink, fontWeight: 600 }}>TwiceTodo</span>
                <span style={{ color: C.inkMuted }}>·</span>
                <span style={{ color: isRetracting && f >= T.retractDone ? C.greenHi : C.cyanHi }}>{statusText}</span>
              </div>
            </div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexShrink: 0 }}>
              <div
                style={{
                  height: 28,
                  padding: '0 9px',
                  borderRadius: 99,
                  border: `1px solid ${badgePulse > 0.1 || isInbox ? 'rgba(255,91,46,0.65)' : C.border}`,
                  background: isInbox ? 'rgba(255,91,46,0.18)' : badgePulse > 0.1 ? 'rgba(255,91,46,0.28)' : 'rgba(255,255,255,0.06)',
                  display: 'flex',
                  alignItems: 'center',
                  gap: 5,
                  color: C.ink,
                  transform: `scale(${1 + badgePulse * 0.14})`,
                }}
              >
                <InboxIcon size={12.5} />
                <span
                  style={{
                    fontFamily: FONT_MONO,
                    fontSize: 11,
                    fontWeight: 600,
                    color: badgeCount > 0 ? C.orangeHi : C.inkSub,
                  }}
                >
                  {badgeCount}
                </span>
              </div>
              <div
                style={{
                  width: 28,
                  height: 28,
                  borderRadius: 99,
                  border: `1px solid ${C.border}`,
                  background: 'rgba(255,255,255,0.06)',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  color: C.inkSub,
                }}
              >
                <GearIcon size={12.5} />
              </div>
            </div>
          </div>

          {/* Capture Mode: Dark Frosted Markdown Receipt */}
          {!isInbox && receiptOpen > 0.005 && (
            <div
              style={{
                maxHeight: receiptOpen * 520,
                overflow: 'hidden',
                padding: `0 10px ${mix(receiptOpen, 0, 10)}px`,
              }}
            >
              <div
                style={{
                  background: C.card,
                  borderRadius: 16,
                  border: `1px solid ${C.border}`,
                  padding: '14px 16px 12px',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 10,
                }}
              >
                {/* Receipt header */}
                <div
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    borderBottom: '1px dashed rgba(255,255,255,0.10)',
                    paddingBottom: 8,
                    fontFamily: FONT_MONO,
                    fontSize: 11,
                    color: C.inkMuted,
                  }}
                >
                  <span>NO.004 · 14:21</span>
                  {tagVisible ? (
                    <span
                      style={{
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: 4,
                        padding: '2px 8px',
                        borderRadius: 99,
                        background: C.cyanSoft,
                        color: C.cyanHi,
                        fontSize: 10.5,
                        transform: `scale(${mix(approach(f, T.calTagSnap, 3.5), 0.78, 1)})`,
                      }}
                    >
                      ↻ 工作日 18:00
                    </span>
                  ) : (
                    <span>✦ IDEA &amp; TODO LAB ✦</span>
                  )}
                </div>

                {/* Markdown body */}
                <div style={{ display: 'flex', flexDirection: 'column', gap: 9, minHeight: 88 }}>
                  {/* Heading line */}
                  <div style={{ fontFamily: FONT_UI, fontSize: 19, fontWeight: 600, color: C.ink, lineHeight: 1.35, minHeight: 26, display: 'flex', alignItems: 'center' }}>
                    {tTitle.shown.startsWith('# ') ? (
                      <>
                        <span style={{ color: C.orange, fontFamily: FONT_MONO, fontSize: 15, marginRight: 6 }}>#</span>
                        <span>{tTitle.shown.slice(2)}</span>
                      </>
                    ) : (
                      <span>{tTitle.shown}</span>
                    )}
                    {f >= T.typeTitle && !tTitle.done && caretOn && (
                      <span style={{ display: 'inline-block', width: 2, height: 19, background: C.cyan, marginLeft: 2 }} />
                    )}
                  </div>

                  {/* Task 1 */}
                  {f >= T.typeLine1 && (
                    <div style={{ display: 'flex', alignItems: 'center', gap: 9, fontFamily: FONT_UI, fontSize: 14.5, color: C.ink }}>
                      <span
                        style={{
                          width: 15,
                          height: 15,
                          borderRadius: 4,
                          border: `1.5px solid ${C.cyan}`,
                          display: 'inline-flex',
                          flexShrink: 0,
                        }}
                      />
                      <span>{tLine1.shown}</span>
                      {!tLine1.done && caretOn && (
                        <span style={{ display: 'inline-block', width: 2, height: 15, background: C.cyan, marginLeft: -6 }} />
                      )}
                    </div>
                  )}

                  {/* Task 2 */}
                  {f >= T.typeLine2 && (
                    <div style={{ display: 'flex', alignItems: 'center', gap: 9, fontFamily: FONT_UI, fontSize: 14.5, color: line2Checked ? C.inkMuted : C.ink }}>
                      <span
                        style={{
                          width: 15,
                          height: 15,
                          borderRadius: 4,
                          border: `1.5px solid ${line2Checked ? C.cyan : C.inkMuted}`,
                          background: line2Checked ? C.cyan : 'transparent',
                          display: 'inline-flex',
                          alignItems: 'center',
                          justifyContent: 'center',
                          flexShrink: 0,
                        }}
                      >
                        {line2Checked && <CheckIcon size={10} />}
                      </span>
                      <span style={{ textDecoration: line2Checked ? 'line-through' : 'none' }}>{tLine2.shown}</span>
                      {(!tLine2.done || (f < T.calOpen && f >= T.line2Check)) && caretOn && (
                        <span style={{ display: 'inline-block', width: 2, height: 15, background: C.cyan, marginLeft: -6 }} />
                      )}
                    </div>
                  )}
                </div>

                {/* Custom Dark Inline Calendar (.rcp-cal) */}
                {calOpen > 0.005 && (
                  <div
                    style={{
                      maxHeight: calOpen * 220,
                      overflow: 'hidden',
                    }}
                  >
                    <div
                      style={{
                        background: C.deep,
                        borderRadius: 12,
                        border: `1px solid ${C.border}`,
                        padding: '10px 12px',
                        display: 'flex',
                        flexDirection: 'column',
                        gap: 8,
                        marginTop: 2,
                      }}
                    >
                      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', fontFamily: FONT_MONO, fontSize: 11.5, color: C.ink }}>
                        <span>2026年 12月</span>
                        <span style={{ padding: '2px 8px', borderRadius: 6, background: 'rgba(255,255,255,0.06)', color: C.cyanHi }}>
                          18 : 00
                        </span>
                      </div>
                      {/* Weekdays header */}
                      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(7, 1fr)', textAlign: 'center', fontFamily: FONT_UI, fontSize: 10, color: C.inkMuted }}>
                        {['一', '二', '三', '四', '五', '六', '日'].map((d) => (
                          <span key={d}>{d}</span>
                        ))}
                      </div>
                      {/* Two compact rows around Dec 14-27 */}
                      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(7, 1fr)', gap: 3, textAlign: 'center', fontFamily: FONT_MONO, fontSize: 11 }}>
                        {[14, 15, 16, 17, 18, 19, 20, 21, 22, 23, 24, 25, 26, 27].map((day) => {
                          const isToday = day === 17;
                          const isSel = day === 18 && dateSelected;
                          return (
                            <span
                              key={day}
                              style={{
                                height: 22,
                                lineHeight: '22px',
                                borderRadius: 6,
                                background: isSel ? C.orange : 'transparent',
                                color: isSel ? '#fff' : isToday ? C.cyanHi : C.inkSub,
                                border: isToday && !isSel ? `1px solid ${C.cyan}` : '1px solid transparent',
                                fontWeight: isSel || isToday ? 600 : 400,
                              }}
                            >
                              {day}
                            </span>
                          );
                        })}
                      </div>
                      {/* Weekly recurrence pills */}
                      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', paddingTop: 4, borderTop: `1px solid ${C.borderSoft}` }}>
                        <div style={{ display: 'flex', gap: 4 }}>
                          <span
                            style={{
                              padding: '2px 7px',
                              borderRadius: 99,
                              fontFamily: FONT_UI,
                              fontSize: 10,
                              background: 'rgba(255,255,255,0.05)',
                              color: C.inkMuted,
                            }}
                          >
                            每天
                          </span>
                          <span
                            style={{
                              padding: '2px 8px',
                              borderRadius: 99,
                              fontFamily: FONT_UI,
                              fontSize: 10,
                              background: weekdaysSelected ? C.orange : 'rgba(255,255,255,0.06)',
                              color: weekdaysSelected ? '#fff' : C.inkSub,
                              fontWeight: weekdaysSelected ? 600 : 400,
                            }}
                          >
                            工作日
                          </span>
                        </div>
                        <div style={{ display: 'flex', gap: 3 }}>
                          {['一', '二', '三', '四', '五', '六', '日'].map((w, idx) => {
                            const lit = weekdaysSelected && idx < 5;
                            return (
                              <span
                                key={w}
                                style={{
                                  width: 19,
                                  height: 19,
                                  lineHeight: '19px',
                                  textAlign: 'center',
                                  borderRadius: 99,
                                  fontFamily: FONT_UI,
                                  fontSize: 9.5,
                                  background: lit ? C.orangeSoft : 'rgba(255,255,255,0.04)',
                                  color: lit ? C.orangeHi : C.inkMuted,
                                  border: `1px solid ${lit ? 'rgba(255,91,46,0.55)' : 'transparent'}`,
                                }}
                              >
                                {w}
                              </span>
                            );
                          })}
                        </div>
                      </div>
                    </div>
                  </div>
                )}

                {/* Receipt footer hint bar */}
                <div
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    paddingTop: 6,
                    borderTop: `1px solid ${C.borderSoft}`,
                    fontFamily: FONT_UI,
                    fontSize: 11,
                    color: C.inkMuted,
                  }}
                >
                  <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                    <KbdChip label="Tab" active={f >= T.tabPress && f <= T.tabPress + 10} accent={C.cyan} />
                    <span>提醒</span>
                  </div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                    <KbdChip label="Ctrl+Enter" active={f >= T.ctrlEnterPress && f <= T.ctrlEnterPress + 14} accent={C.orange} />
                    <span>投递</span>
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* Inbox Mode: 4-Segment Inline List + Recurring Rollover */}
          {isInbox && (
            <div style={{ padding: '2px 10px 10px', display: 'flex', flexDirection: 'column', gap: 8 }}>
              {/* 4-segment bar */}
              <div
                style={{
                  display: 'grid',
                  gridTemplateColumns: 'repeat(4, 1fr)',
                  gap: 4,
                  background: C.deep,
                  padding: 3,
                  borderRadius: 11,
                  border: `1px solid ${C.borderSoft}`,
                  fontFamily: FONT_UI,
                  fontSize: 11.5,
                  textAlign: 'center',
                }}
              >
                {[
                  { label: '待办 4', active: true },
                  { label: '进行中 1', active: false },
                  { label: '已完成 2', active: false },
                  { label: '全部 7', active: false },
                ].map((seg) => (
                  <div
                    key={seg.label}
                    style={{
                      padding: '5px 0',
                      borderRadius: 8,
                      background: seg.active ? C.card : 'transparent',
                      color: seg.active ? C.ink : C.inkMuted,
                      fontWeight: seg.active ? 600 : 400,
                      border: seg.active ? `1px solid ${C.border}` : '1px solid transparent',
                    }}
                  >
                    {seg.label}
                  </div>
                ))}
              </div>

              {/* Ticket 1: NO.004 */}
              <div
                style={{
                  background: inboxRolled ? `rgba(52,211,153,${mix(pRoll, 0.14, 0.06)})` : C.card,
                  borderRadius: 14,
                  border: `1px solid ${inboxRolled ? 'rgba(52,211,153,0.45)' : C.border}`,
                  padding: '11px 13px',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 7,
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                    <span style={{ fontFamily: FONT_MONO, fontSize: 10.5, color: C.inkMuted }}>NO.004</span>
                    <span
                      style={{
                        padding: '1px 7px',
                        borderRadius: 99,
                        background: inboxRolled ? C.greenSoft : C.cyanSoft,
                        color: inboxRolled ? C.greenHi : C.cyanHi,
                        fontFamily: FONT_MONO,
                        fontSize: 10,
                      }}
                    >
                      {inboxRolled ? '↻ 下周一 18:00' : '↻ 工作日 18:00'}
                    </span>
                  </div>
                  <span
                    style={{
                      padding: '2px 8px',
                      borderRadius: 99,
                      fontFamily: FONT_UI,
                      fontSize: 10.5,
                      background: inboxRolled ? C.greenSoft : C.orangeSoft,
                      color: inboxRolled ? C.greenHi : C.orangeHi,
                      fontWeight: 500,
                    }}
                  >
                    {inboxRolled ? '已滚期至下周一' : '完成'}
                  </span>
                </div>
                <div style={{ fontFamily: FONT_UI, fontSize: 15, fontWeight: 600, color: C.ink }}>周五版本发布</div>
                <div style={{ display: 'flex', alignItems: 'center', gap: 7, fontFamily: FONT_UI, fontSize: 12.5, color: inboxSubChecked && !inboxRolled ? C.inkMuted : C.inkSub }}>
                  <span
                    style={{
                      width: 13,
                      height: 13,
                      borderRadius: 3.5,
                      border: `1.5px solid ${inboxSubChecked && !inboxRolled ? C.cyan : C.inkMuted}`,
                      background: inboxSubChecked && !inboxRolled ? C.cyan : 'transparent',
                      display: 'inline-flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                    }}
                  >
                    {inboxSubChecked && !inboxRolled && <CheckIcon size={9} />}
                  </span>
                  <span style={{ textDecoration: inboxSubChecked && !inboxRolled ? 'line-through' : 'none' }}>核对安装包与签名</span>
                </div>
              </div>

              {/* Ticket 2: NO.003 */}
              <div
                style={{
                  background: C.card,
                  borderRadius: 14,
                  border: `1px solid ${C.borderSoft}`,
                  padding: '10px 13px',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                }}
              >
                <div style={{ display: 'flex', flexDirection: 'column', gap: 3 }}>
                  <span style={{ fontFamily: FONT_MONO, fontSize: 10, color: C.inkMuted }}>NO.003 · 今日 16:30</span>
                  <span style={{ fontFamily: FONT_UI, fontSize: 14, color: C.ink }}>整理用户反馈</span>
                </div>
                <span style={{ fontFamily: FONT_UI, fontSize: 10.5, color: C.inkMuted, padding: '2px 7px', borderRadius: 99, background: 'rgba(255,255,255,0.05)' }}>待办</span>
              </div>

              {/* Ticket 3: NO.002 */}
              <div
                style={{
                  background: C.card,
                  borderRadius: 14,
                  border: `1px solid ${C.borderSoft}`,
                  padding: '10px 13px',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                }}
              >
                <div style={{ display: 'flex', flexDirection: 'column', gap: 3 }}>
                  <span style={{ fontFamily: FONT_MONO, fontSize: 10, color: C.inkMuted }}>NO.002 · 11:10</span>
                  <span style={{ fontFamily: FONT_UI, fontSize: 14, color: C.ink }}>备份设计稿资产</span>
                </div>
                <span style={{ fontFamily: FONT_UI, fontSize: 10.5, color: C.cyanHi, padding: '2px 7px', borderRadius: 99, background: C.cyanSoft }}>进行中</span>
              </div>
            </div>
          )}
        </div>
      </LiquidRing>
    </div>
  );
};

/** Beat 6a：到期顶置实时活动横条（422×54px 发光胶囊） */
const DueActivityStage: React.FC = () => {
  const f = useCurrentFrame();
  if (f < T.dueStart || f >= T.obsidianStart) return null;

  const pIn = approach(f, T.dueStart, 4);
  const pOut = f >= T.obsidianStart - 10 ? accel(f, T.obsidianStart - 10, 10) : 0;
  const donePressed = f >= T.dueClick;
  const idle = live(f, { drift: 3, push: 0.005, roll: 0, start: T.dueStart, seed: 19 });

  return (
    <div
      style={{
        position: 'absolute',
        inset: 0,
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        transform: `translate(${idle.x}px, ${idle.y + mix(pIn, -70, 18) - pOut * 60}px) scale(${1.75 * idle.scale * mix(pIn, 0.85, 1) * (1 - pOut * 0.15)})`,
        opacity: clamp(pIn * 2.5) * (1 - pOut),
        zIndex: 25,
      }}
    >
      <LiquidRing radius={99}>
        <div
          style={{
            width: 422,
            height: 54,
            borderRadius: 99,
            background: C.shell,
            padding: '0 10px 0 14px',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 11 }}>
            <LogoEyes mood={donePressed ? 'happy' : 'due'} size={28} idPrefix="due" />
            <div style={{ display: 'flex', flexDirection: 'column', gap: 1 }}>
              <span style={{ fontFamily: FONT_UI, fontSize: 10.5, color: donePressed ? C.greenHi : C.orangeHi, fontWeight: 600 }}>
                {donePressed ? '已完成' : '到期提醒'}
              </span>
              <span style={{ fontFamily: FONT_UI, fontSize: 13.5, color: C.ink, fontWeight: 500 }}>
                整理用户反馈 · 16:30
              </span>
            </div>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
            <span
              style={{
                padding: '6px 12px',
                borderRadius: 99,
                background: 'rgba(255,255,255,0.08)',
                color: C.inkSub,
                fontFamily: FONT_UI,
                fontSize: 11.5,
              }}
            >
              稍后
            </span>
            <span
              style={{
                padding: '6px 14px',
                borderRadius: 99,
                background: donePressed ? C.green : `linear-gradient(135deg, ${C.orangeHi}, ${C.orange})`,
                color: donePressed ? '#07080c' : '#ffffff',
                fontFamily: FONT_UI,
                fontSize: 11.5,
                fontWeight: 600,
                transform: donePressed ? 'scale(0.94)' : 'scale(1)',
              }}
            >
              {donePressed ? '已处理' : '完成'}
            </span>
          </div>
        </div>
      </LiquidRing>
    </div>
  );
};

/** Beat 6b：Obsidian 本地按日汇总精准锚点同步 */
const ObsidianStage: React.FC = () => {
  const f = useCurrentFrame();
  if (f < T.obsidianStart || f >= T.lockup + 8) return null;

  const pIn = approach(f, T.obsidianStart, 4.5);
  const pOut = f >= T.lockup - 10 ? accel(f, T.lockup - 10, 10) : 0;
  const synced = f >= T.obsidianSync;
  const pSync = synced ? approach(f, T.obsidianSync, 4) : 0;
  const idle = live(f, { drift: 3, push: 0.005, roll: 0, start: T.obsidianStart, seed: 31 });

  return (
    <div
      style={{
        position: 'absolute',
        inset: 0,
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        paddingTop: 56,
        transform: `translate(${idle.x}px, ${idle.y + mix(pIn, 54, 0)}px) scale(${mix(pIn, 0.92, 1) * idle.scale * (1 - pOut * 0.2)})`,
        opacity: clamp(pIn * 2.5) * (1 - pOut),
        zIndex: 25,
      }}
    >
      <div
        style={{
          width: 1020,
          borderRadius: 20,
          background: C.editorBg,
          border: `1px solid ${synced ? 'rgba(52,211,153,0.38)' : C.border}`,
          overflow: 'hidden',
          display: 'flex',
          flexDirection: 'column',
        }}
      >
        {/* Header */}
        <div
          style={{
            height: 56,
            background: C.editorBar,
            borderBottom: `1px solid ${C.borderSoft}`,
            padding: '0 24px',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
            <Brand name="obsidian" size={24} />
            <span style={{ fontFamily: FONT_MONO, fontSize: 17, color: C.ink }}>
              Daily / 2026-12-17.md
            </span>
          </div>
          <span
            style={{
              padding: '4px 12px',
              borderRadius: 99,
              fontFamily: FONT_UI,
              fontSize: 13.5,
              background: synced ? C.greenSoft : C.cyanSoft,
              color: synced ? C.greenHi : C.cyanHi,
              fontWeight: 500,
            }}
          >
            {synced ? '已同步 · 锚点无损写入' : '监听本地变更'}
          </span>
        </div>

        {/* Markdown content */}
        <div style={{ padding: '28px 36px', display: 'flex', flexDirection: 'column', gap: 14, fontFamily: FONT_MONO, fontSize: 20, lineHeight: 1.5 }}>
          <div style={{ color: C.inkMuted, fontSize: 16 }}>## 今日随记（原有内容保持不变）</div>
          <div style={{ color: C.inkSub, fontSize: 17 }}>- 上午完成 Windows 安装包构建校验。</div>
          <div style={{ height: 4 }} />
          <div style={{ color: C.ink, fontSize: 22, fontFamily: FONT_UI, fontWeight: 600 }}>## 双击待办</div>
          <div
            style={{
              background: synced ? `rgba(52,211,153,${mix(pSync, 0.16, 0.08)})` : C.card,
              border: `1px solid ${synced ? 'rgba(52,211,153,0.42)' : C.borderSoft}`,
              borderRadius: 12,
              padding: '14px 18px',
              display: 'flex',
              flexDirection: 'column',
              gap: 8,
            }}
          >
            <span style={{ color: C.inkMuted, fontSize: 14.5 }}>{'<!-- drt:start:004 -->'}</span>
            <span style={{ color: C.cyanHi, fontSize: 18 }}>### NO.004 · 周五版本发布（↻ 下周一 18:00）</span>
            <span style={{ color: synced ? C.greenHi : C.ink, fontSize: 18 }}>
              {synced ? '- [x] 核对安装包与签名' : '- [ ] 核对安装包与签名'}
            </span>
            <span style={{ color: C.greenHi, fontSize: 18 }}>- [x] 更新更新日志</span>
            <span style={{ color: C.inkMuted, fontSize: 14.5 }}>{'<!-- drt:end:004 -->'}</span>
          </div>
        </div>
      </div>
    </div>
  );
};

/** Beat 7：品牌定版（最后 1.6s 完全静止，无 SFX） */
const LockupStage: React.FC = () => {
  const f = useCurrentFrame();
  if (f < T.lockup) return null;

  const pIcon = settle(f, T.lockup, 5.5);
  const pTitle = settle(f, T.lockup + 12, 5.5);
  const pSub = settle(f, T.lockup + 22, 5.5);
  const pMeta = settle(f, T.lockup + 32, 5.5);
  const settled = f >= T.lockupRest;

  return (
    <div
      style={{
        position: 'absolute',
        inset: 0,
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        justifyContent: 'center',
        gap: 24,
        zIndex: 30,
      }}
    >
      <div
        style={{
          transform: settled ? 'none' : `scale(${mix(pIcon, 0.65, 1)}) translateY(${mix(pIcon, 24, 0)}px)`,
          opacity: settled ? 1 : clamp(pIcon * 2.2),
        }}
      >
        <AltKeycap size={132} />
      </div>

      <div style={{ overflow: 'hidden', padding: '4px 16px' }}>
        <div
          style={{
            fontFamily: FONT_UI,
            fontSize: 66,
            fontWeight: 600,
            color: C.ink,
            letterSpacing: '0.01em',
            lineHeight: 1.15,
            transform: settled ? 'none' : `translateY(${mix(pTitle, 56, 0)}px)`,
            opacity: settled ? 1 : clamp(pTitle * 2.4),
          }}
        >
          TwiceTodo · 双击待办
        </div>
      </div>

      <div
        style={{
          fontFamily: FONT_UI,
          fontSize: 32,
          color: C.inkSub,
          letterSpacing: '0.02em',
          transform: settled ? 'none' : `translateY(${mix(pSub, 24, 0)}px)`,
          opacity: settled ? 1 : clamp(pSub * 2.2),
        }}
      >
        不用打开软件，双击 Alt 即刻记待办
      </div>

      <div
        style={{
          fontFamily: FONT_MONO,
          fontSize: 20,
          color: C.inkMuted,
          marginTop: 4,
          opacity: settled ? 1 : clamp(pMeta * 2),
        }}
      >
        Windows 10/11 x64 · v1.0.0 · 离线可用
      </div>
    </div>
  );
};

/** 稀疏干脆的 UI 音效打点（无尾音 SFX，遵循 taste.md） */
function buildCues(): Cue[] {
  const cues: Cue[] = [
    { at: T.tap1, src: 'audio/tap-finger.mp3', volume: 0.55, rate: 0.98 },
    { at: T.tap2, src: 'audio/tap-finger.mp3', volume: 0.62, rate: 1.06 },
    { at: T.orbBloom + 4, src: 'audio/card-snap.mp3', volume: 0.32, rate: 1.1 },
    { at: T.line2Check, src: 'audio/click-soft.mp3', volume: 0.42 },
    { at: T.tabPress, src: 'audio/space-tap.mp3', volume: 0.36, rate: 1.08 },
    { at: T.calClickDate, src: 'audio/click-soft.mp3', volume: 0.44 },
    { at: T.calClickWeekdays, src: 'audio/toggle-on.mp3', volume: 0.42 },
    { at: T.ctrlEnterPress, src: 'audio/enter.mp3', volume: 0.52 },
    { at: T.retractStart + 2, src: 'audio/stack-collapse.mp3', volume: 0.34, rate: 1.15 },
    { at: T.inboxStart + 2, src: 'audio/card-snap.mp3', volume: 0.3, rate: 1.02 },
    { at: T.inboxCheck, src: 'audio/click-soft.mp3', volume: 0.44 },
    { at: T.inboxDone, src: 'audio/complete-done.mp3', volume: 0.38, rate: 1.05 },
    { at: T.dueStart + 4, src: 'audio/notification-pop.mp3', volume: 0.35 },
    { at: T.dueClick, src: 'audio/click-soft.mp3', volume: 0.45 },
    { at: T.obsidianSync, src: 'audio/toggle-on.mp3', volume: 0.34, rate: 1.12 },
  ];

  // Subtle mechanical key clicks on sampled characters during Beat 2
  const sampleTyping = (start: number, count: number, step: number) => {
    for (let i = 0; i < count; i += 2) {
      cues.push({
        at: Math.round(start + i * step),
        src: 'audio/type.mp3',
        volume: 0.24,
        rate: 0.94 + ((i * 7) % 10) * 0.014,
      });
    }
  };
  sampleTyping(T.typeTitle, TITLE_TEXT.length, 2.8);
  sampleTyping(T.typeLine1, LINE1_TEXT.length, 2.8);
  sampleTyping(T.typeLine2, LINE2_TEXT.length, 2.8);
  return cues;
}

const SOUND_CUES = buildCues();

export const Film: React.FC = () => {
  useTwiceFonts();
  const f = useCurrentFrame();

  // Beat 1: Editor backdrop (already moving on frame 0!)
  const editorPush = 1 + 0.035 * creep(f, 0, T.orbBloom);
  const pEditorOut = f >= T.orbBloom + 6 ? at(f, T.orbBloom + 6, 30, ease.inOut) : 0;
  const editorOpacity = f < T.captureStart + 10 ? 1 - pEditorOut : 0;
  const editorScale = editorPush + pEditorOut * 0.22;
  const editorY = pEditorOut * 120;

  // Beat 1: ALT² keycap prompt
  const pKeyIn = f >= T.keyIn ? approach(f, T.keyIn, 4) : 0;
  const pKeyOut = f >= T.tap2 + 12 ? accel(f, T.tap2 + 12, 12) : 0;
  const showKey = f >= T.keyIn && f < T.tap2 + 26;

  // Cursor tracks (Beat 3 calendar, Beat 5 inbox, Beat 6a due bar)
  const showCalCursor = f >= T.calOpen + 10 && f <= T.calClose + 6;
  const showInboxCursor = f >= T.inboxStart + 20 && f <= T.inboxDone + 22;
  const showDueCursor = f >= T.dueStart + 16 && f <= T.dueClick + 16;

  return (
    <AbsoluteFill style={{ background: C.ground }}>
      <Ground color={C.ground} />

      {/* Background music bed + synchronized tactile SFX */}
      <Music
        src="audio/bgm-tech.mp3"
        startFrom={12}
        volume={db(-11)}
        fadeIn={18}
        fadeOut={60}
        enterAt={0}
        endAt={T.end - 4}
        duck={[T.tap2, T.retractDone, T.inboxDone, T.obsidianSync]}
        duckBy={0.28}
      />
      <Cues cues={SOUND_CUES} />

      {/* Beat 1–6: Single centered Chinese headlines (zero overlap, locked baseline) */}
      <Headline text="不用打开软件" start={-4} end={T.h1Swap - 4} top={84} fontSize={58} />
      <Headline text="双击 Alt 即刻记" start={T.h1Swap} end={T.captureStart - 4} top={84} fontSize={58} />
      <Headline text="敲字即吐 Markdown 小票" start={T.captureStart} end={T.calStart - 4} top={84} fontSize={52} />
      <Headline text="每周循环 暗夜日历" start={T.calStart} end={T.retractStart - 4} top={84} fontSize={52} />
      <Headline text="投递归档 用完即隐" start={T.retractStart} end={T.inboxStart - 4} top={84} fontSize={54} />
      <Headline text="岛内收件箱 无抽屉切换" start={T.inboxStart} end={T.dueStart - 4} top={84} fontSize={52} />
      <Headline text="到期顶置提醒" start={T.dueStart} end={T.obsidianStart - 4} top={84} fontSize={54} />
      <Headline text="Obsidian 本地自动同步" start={T.obsidianStart} end={T.lockup - 4} top={84} fontSize={52} />

      {/* Beat 1: Uncluttered desktop editor */}
      <EditorBackdrop opacity={editorOpacity} scale={editorScale} y={editorY} />

      {/* Beat 1: Double-tap ALT² keycap */}
      {showKey && (
        <div
          style={{
            position: 'absolute',
            left: '50%',
            bottom: 120,
            transform: `translate(-50%, ${mix(pKeyIn, 50, 0) + pKeyOut * 90}px) scale(${mix(pKeyIn, 0.72, 1) * (1 - pKeyOut * 0.25)})`,
            opacity: clamp(pKeyIn * 2.5) * (1 - pKeyOut),
            zIndex: 35,
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            gap: 14,
          }}
        >
          <AltKeycap size={116} taps={[T.tap1, T.tap2]} />
          <span style={{ fontFamily: FONT_MONO, fontSize: 16, color: C.inkSub, letterSpacing: '0.04em' }}>
            双击 Alt 唤出
          </span>
        </div>
      )}

      {/* Beat 1–5: Obsidian Dynamic Island */}
      <IslandStage />

      {/* Beat 3 Cursor: click Dec 18 -> click 工作日 */}
      {showCalCursor && (
        <Cursor
          start={T.calOpen + 10}
          exitAt={T.calClose}
          size={30}
          keys={[
            { f: T.calOpen + 10, x: 1220, y: 760 },
            { f: T.calClickDate, x: 1030, y: 578, curve: ease.out },
            { f: T.calClickWeekdays, x: 794, y: 672, curve: ease.inOut },
            { f: T.calClose, x: 860, y: 730, curve: ease.out },
          ]}
          clicks={[T.calClickDate, T.calClickWeekdays]}
        />
      )}

      {/* Beat 5 Cursor: check subtask -> click 完成 (rollover) */}
      {showInboxCursor && (
        <Cursor
          start={T.inboxStart + 20}
          exitAt={T.inboxDone + 14}
          size={30}
          keys={[
            { f: T.inboxStart + 20, x: 1240, y: 640 },
            { f: T.inboxCheck, x: 684, y: 466, curve: ease.out },
            { f: T.inboxDone, x: 1216, y: 382, curve: ease.inOut },
            { f: T.inboxDone + 14, x: 1260, y: 420, curve: ease.out },
          ]}
          clicks={[T.inboxCheck, T.inboxDone]}
        />
      )}

      {/* Beat 6a Cursor: click 完成 on due pill */}
      {showDueCursor && (
        <Cursor
          start={T.dueStart + 16}
          exitAt={T.dueClick + 10}
          size={32}
          keys={[
            { f: T.dueStart + 16, x: 1380, y: 700 },
            { f: T.dueClick, x: 1262, y: 558, curve: ease.out },
          ]}
          clicks={[T.dueClick]}
        />
      )}

      {/* Beat 6a: Live Activity Due Pill */}
      <DueActivityStage />

      {/* Beat 6b: Obsidian Local Sync */}
      <ObsidianStage />

      {/* Beat 7: Brand Lockup */}
      <LockupStage />
    </AbsoluteFill>
  );
};

export const duration = T.end;
