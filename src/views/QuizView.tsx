import { createEffect, createMemo, createSignal, For, Show } from 'solid-js';
import { getQuizDetail, resetQuizProgress, upsertQuizProgress } from '../api';
import { Icon } from '../components/Icon';
import { Shell } from '../components/Shell';
import { navigate } from '../router';
import { setPracticeTopics } from '../state';
import type { QuizDetailResponse, QuizQuestionItem } from '../types';

interface RecordedAnswer {
  value: string;
  correct: boolean;
}

function checkCorrectness(q: QuizQuestionItem, val: string): boolean {
  if (q.type === 'mcq') {
    if (typeof q.correct === 'number' && q.options) {
      return val === q.options[q.correct];
    }
    return val.trim().toLowerCase() === String(q.answer || '').trim().toLowerCase();
  }
  if (q.type === 'tf') {
    if (typeof q.correct === 'boolean') {
      return (val.toLowerCase() === 'true') === q.correct;
    }
    return val.trim().toLowerCase() === String(q.answer || '').trim().toLowerCase();
  }
  return val.trim().toLowerCase() === String(q.answer || '').trim().toLowerCase();
}

export function QuizView(props: { topicId: string }) {
  const [loading, setLoading] = createSignal(true);
  const [notFound, setNotFound] = createSignal(false);
  const [quizData, setQuizData] = createSignal<QuizDetailResponse | null>(null);
  const [answers, setAnswers] = createSignal<Record<number, RecordedAnswer>>({});
  const [currentIndex, setCurrentIndex] = createSignal(0);
  const [isDone, setIsDone] = createSignal(false);
  const [picked, setPicked] = createSignal<string | null>(null);
  const [fibDraft, setFibDraft] = createSignal('');

  createEffect(
    () => props.topicId,
    (id) => {
      let cancelled = false;
      setLoading(true);
      setNotFound(false);
      setQuizData(null);
      setAnswers({});
      setCurrentIndex(0);
      setIsDone(false);
      setPicked(null);
      setFibDraft('');

      getQuizDetail(id)
        .then((data) => {
          if (cancelled) return;
          const loadedAnswers: Record<number, RecordedAnswer> = {};
          const questions = data.questions || [];
          if (data.progress?.answers) {
            for (const [k, v] of Object.entries(data.progress.answers)) {
              const idx = parseInt(k, 10);
              if (!isNaN(idx) && questions[idx]) {
                const q = questions[idx];
                const rawVal = typeof v === 'object' && v !== null && 'value' in v ? v.value : v;
                const answerStr = String(rawVal);
                loadedAnswers[idx] = {
                  value: answerStr,
                  correct: checkCorrectness(q, answerStr),
                };
              }
            }
          }

          let firstUnanswered = 0;
          for (let idx = 0; idx < questions.length; idx++) {
            if (!loadedAnswers[idx]) {
              firstUnanswered = idx;
              break;
            }
          }

          const completed =
            Boolean(data.progress?.isCompleted) ||
            (questions.length > 0 && Object.keys(loadedAnswers).length >= questions.length);

          setQuizData(data);
          setAnswers(loadedAnswers);
          setCurrentIndex(firstUnanswered);
          setIsDone(completed);
          setPicked(loadedAnswers[firstUnanswered]?.value ?? null);
          setFibDraft(loadedAnswers[firstUnanswered]?.value ?? '');
        })
        .catch(() => {
          if (!cancelled) {
            setNotFound(true);
          }
        })
        .finally(() => {
          if (!cancelled) {
            setLoading(false);
          }
        });

      return () => {
        cancelled = true;
      };
    }
  );

  const questions = createMemo(() => quizData()?.questions || []);
  const total = createMemo(() => questions().length);
  const currentQuestion = createMemo<QuizQuestionItem | null>(() => {
    const list = questions();
    return list[currentIndex()] ?? null;
  });
  const savedAnswer = createMemo<RecordedAnswer | undefined>(() => answers()[currentIndex()]);
  const isChecked = createMemo(() => Boolean(savedAnswer()));
  const answeredCount = createMemo(() => Object.keys(answers()).length);
  const score = createMemo(
    () => Object.values(answers()).filter((a) => a.correct).length
  );

  const crumbs = createMemo(() => {
    const data = quizData();
    if (data) {
      return [
        { label: 'Learn' },
        { label: 'Practice', href: '#/practice' },
        { label: data.card.title },
      ];
    }
    return [
      { label: 'Learn' },
      { label: 'Practice', href: '#/practice' },
      { label: notFound() ? 'Not Found' : 'Loading...' },
    ];
  });

  const canCheck = createMemo(() => {
    const q = currentQuestion();
    if (!q || isChecked()) return false;
    if (q.type === 'fib') {
      return fibDraft().trim().length > 0;
    }
    return picked() !== null;
  });

  function goToQuestion(nextIdx: number): void {
    const existing = answers()[nextIdx];
    setCurrentIndex(nextIdx);
    setPicked(existing?.value ?? null);
    setFibDraft(existing?.value ?? '');
  }

  async function handleCheckAnswer(): Promise<void> {
    const q = currentQuestion();
    if (!q || isChecked()) return;

    const userValue = q.type === 'fib' ? fibDraft().trim() : picked() || '';
    if (!userValue) return;

    const idx = currentIndex();
    const isCorrect = checkCorrectness(q, userValue);
    setAnswers((prev) => ({
      ...prev,
      [idx]: { value: userValue, correct: isCorrect },
    }));
    setPracticeTopics([]);

    try {
      await upsertQuizProgress(props.topicId, {
        questionIndex: idx,
        selectedAnswer: userValue,
        isCorrect,
      });
    } catch {
      // Local answer already recorded
    }
  }

  function handleNext(): void {
    if (currentIndex() >= total() - 1) {
      setIsDone(true);
    } else {
      goToQuestion(currentIndex() + 1);
    }
  }

  function handlePrev(): void {
    if (currentIndex() > 0) {
      goToQuestion(currentIndex() - 1);
    }
  }

  async function handleRetry(): Promise<void> {
    try {
      await resetQuizProgress(props.topicId);
    } catch {
      // ignore
    }
    setAnswers({});
    setPracticeTopics([]);
    setIsDone(false);
    setCurrentIndex(0);
    setPicked(null);
    setFibDraft('');
  }

  return (
    <Shell activeNav="practice" crumbs={crumbs()}>
      <Show
        when={!loading()}
        fallback={
          <div class="page qz-page p-6 max-w-2xl mx-auto w-full animate-pulse">
            <div class="flex justify-between items-baseline mb-4">
              <div class="h-7 w-48 bg-brand-line/60 rounded-lg" />
              <div class="h-4 w-24 bg-brand-line/40 rounded" />
            </div>
            <div class="h-1.5 w-full bg-brand-line/40 rounded-full mb-6" />
            <div class="bg-brand-surface border border-brand-line rounded-xl p-6 sm:p-7 shadow-xs space-y-4">
              <div class="h-3 w-20 bg-brand-line/50 rounded" />
              <div class="h-6 w-3/4 bg-brand-line/60 rounded" />
              <div class="space-y-3 pt-3">
                <div class="h-12 bg-brand-surface2/60 rounded-xl border border-brand-line/40" />
                <div class="h-12 bg-brand-surface2/60 rounded-xl border border-brand-line/40" />
                <div class="h-12 bg-brand-surface2/60 rounded-xl border border-brand-line/40" />
                <div class="h-12 bg-brand-surface2/60 rounded-xl border border-brand-line/40" />
              </div>
            </div>
          </div>
        }
      >
        <Show
          when={!notFound() && quizData()}
          fallback={
            <div class="page qz-page">
              <div class="qz-card qz-result">
                <h2 style={{ 'font-size': '19px' }}>Practice session not found</h2>
                <p class="sub">Could not load the requested practice quiz.</p>
                <div class="btnrow">
                  <a
                    class="btn dark lg"
                    href="#/practice"
                    onClick={(e) => {
                      e.preventDefault();
                      navigate('#/practice');
                    }}
                  >
                    Return to Practice Library
                  </a>
                </div>
              </div>
            </div>
          }
        >
          {(data) => (
            <Show
              when={!isDone()}
              fallback={
                <div class="page qz-page p-6 max-w-xl mx-auto w-full">
                  <div class="qz-card qz-result bg-brand-surface border border-brand-line rounded-2xl p-8 sm:p-12 text-center shadow-xs flex flex-col items-center">
                    <div class="c-label text-[10px] font-bold tracking-wider text-emerald-700 dark:text-emerald-400 uppercase">
                      COMPLETED
                    </div>
                    <div class="qz-score text-5xl font-extrabold tracking-tight text-brand-text my-3">
                      {`${score()}/${total()}`}
                    </div>
                    <p class="sub text-sm text-brand-muted max-w-md">
                      {`You got ${score()} out of ${total()} questions right on "${data().card.title}".`}
                    </p>
                    <div class="btnrow flex items-center justify-center gap-3 mt-6">
                      <button
                        type="button"
                        class="btn lg inline-flex items-center justify-center px-5 py-2.5 rounded-lg text-xs font-semibold bg-brand-surface border border-brand-line text-brand-text hover:bg-brand-surface2 transition-colors"
                        id="quiz-retry-btn"
                        onClick={() => void handleRetry()}
                      >
                        Retry
                      </button>
                      <a
                        class="btn dark lg inline-flex items-center justify-center px-5 py-2.5 rounded-lg text-xs font-semibold bg-[#0e1a2c] dark:bg-white text-white dark:text-[#0e1a2c] hover:opacity-90 transition-opacity"
                        href="#/practice"
                        id="quiz-back-btn"
                        onClick={(e) => {
                          e.preventDefault();
                          navigate('#/practice');
                        }}
                      >
                        Back to Practice
                      </a>
                    </div>
                  </div>
                </div>
              }
            >
              <Show when={currentQuestion()}>
                {(q) => {
                  const typeLabel = createMemo(() =>
                    q().type === 'mcq'
                      ? 'MULTIPLE CHOICE'
                      : q().type === 'tf'
                      ? 'TRUE OR FALSE'
                      : 'FILL IN THE BLANK'
                  );

                  const fibParts = createMemo(() => q().prompt.split('___'));

                  return (
                    <div class="page qz-page p-6 max-w-2xl mx-auto w-full">
                      <div class="qz-top flex justify-between items-baseline gap-3 flex-wrap mb-2">
                        <h1 class="pg text-2xl font-bold tracking-tight text-brand-text">
                          {data().card.title}
                        </h1>
                        <span class="qz-count text-xs font-semibold text-brand-muted">
                          {`Question ${currentIndex() + 1} of ${total()}`}
                        </span>
                      </div>

                      <div class="bar h-1.5 bg-brand-line rounded-full overflow-hidden my-3">
                        <i
                          class="block h-full bg-emerald-500 transition-all duration-300"
                          style={{
                            width: `${total() > 0 ? Math.round((answeredCount() / total()) * 100) : 0}%`,
                          }}
                        />
                      </div>

                      <div class="qz-card bg-brand-surface border border-brand-line rounded-xl p-6 sm:p-7 shadow-xs">
                        <div class="qz-type text-[10px] font-bold tracking-wider text-brand-muted uppercase mb-2">
                          {typeLabel()}
                        </div>
                        <div class="qz-q text-lg font-semibold tracking-tight text-brand-text mb-4">
                          {q().type === 'fib' ? '' : q().prompt}
                        </div>

                        <Show when={q().type === 'mcq' && q().options}>
                          <div
                            class="qz-opts flex flex-col gap-2.5 my-4"
                            id="mcq-opts"
                            role="radiogroup"
                            aria-label="Question choices"
                          >
                            <For each={q().options || []}>
                              {(opt, idx) => {
                                const isOptCorrect = () => checkCorrectness(q(), opt);
                                const isSelected = () => opt === picked();
                                const isWrongPick = () =>
                                  isChecked() && !isOptCorrect() && opt === savedAnswer()?.value;
                                const isCorrectReveal = () => isChecked() && isOptCorrect();
                                const letter = () => 'ABCD'[idx()] || `${idx() + 1}`;

                                return (
                                  <button
                                    type="button"
                                    data-opt={opt}
                                    role="radio"
                                    aria-checked={isSelected() ? 'true' : 'false'}
                                    disabled={isChecked()}
                                    onClick={() => {
                                      if (!isChecked()) {
                                        setPicked(opt);
                                      }
                                    }}
                                    class={[
                                      'qz-opt flex items-center gap-3 text-left border rounded-xl p-3.5 text-sm font-medium w-full transition-all cursor-pointer',
                                      {
                                        'correct border-emerald-500 bg-emerald-50 text-emerald-950 dark:border-emerald-500 dark:bg-emerald-950/60 dark:text-emerald-100':
                                          isCorrectReveal(),
                                        'wrong border-rose-500 bg-rose-50 text-rose-950 dark:border-rose-500 dark:bg-rose-950/60 dark:text-rose-100':
                                          isWrongPick(),
                                        'sel border-indigo-500 bg-indigo-50/80 text-indigo-950 dark:border-indigo-400 dark:bg-indigo-950/60 dark:text-indigo-100':
                                          !isChecked() && isSelected(),
                                        'border-brand-line bg-brand-surface2 text-brand-text hover:border-brand-muted/60':
                                          !isCorrectReveal() &&
                                          !isWrongPick() &&
                                          !(!isChecked() && isSelected()),
                                      },
                                    ]}
                                  >
                                    <span
                                      class={[
                                        'qz-letter shrink-0 w-6 h-6 rounded-full flex items-center justify-center text-xs font-bold transition-colors',
                                        {
                                          'bg-emerald-600 text-white': isCorrectReveal(),
                                          'bg-rose-600 text-white': isWrongPick(),
                                          'bg-indigo-600 text-white':
                                            !isChecked() && isSelected(),
                                          'bg-brand-line/60 text-brand-muted':
                                            !isCorrectReveal() &&
                                            !isWrongPick() &&
                                            !(!isChecked() && isSelected()),
                                        },
                                      ]}
                                    >
                                      {letter()}
                                    </span>
                                    <span class="flex-1 min-w-0">{opt}</span>
                                    <Show when={isCorrectReveal()}>
                                      <span class="ic ml-auto shrink-0 text-emerald-700 dark:text-emerald-400">
                                        <Icon name="check" size={15} />
                                      </span>
                                    </Show>
                                  </button>
                                );
                              }}
                            </For>
                          </div>
                        </Show>

                        <Show when={q().type === 'tf'}>
                          <div
                            class="qz-tf flex gap-3 my-4"
                            id="tf-opts"
                            role="radiogroup"
                            aria-label="True or False choices"
                          >
                            <For each={['True', 'False']}>
                              {(val) => {
                                const isValCorrect = () => checkCorrectness(q(), val);
                                const isSelected = () =>
                                  picked() !== null &&
                                  picked()!.toLowerCase() === val.toLowerCase();
                                const isCorrectReveal = () => isChecked() && isValCorrect();
                                const isWrongPick = () =>
                                  isChecked() &&
                                  !isValCorrect() &&
                                  savedAnswer()?.value.toLowerCase() === val.toLowerCase();

                                return (
                                  <button
                                    type="button"
                                    data-val={val}
                                    role="radio"
                                    aria-checked={isSelected() ? 'true' : 'false'}
                                    disabled={isChecked()}
                                    onClick={() => {
                                      if (!isChecked()) {
                                        setPicked(val);
                                      }
                                    }}
                                    class={[
                                      'flex-1 py-3.5 px-4 rounded-xl border font-bold text-sm transition-all cursor-pointer',
                                      {
                                        'correct border-emerald-500 bg-emerald-50 text-emerald-950 dark:border-emerald-500 dark:bg-emerald-950/60 dark:text-emerald-100':
                                          isCorrectReveal(),
                                        'wrong border-rose-500 bg-rose-50 text-rose-950 dark:border-rose-500 dark:bg-rose-950/60 dark:text-rose-100':
                                          isWrongPick(),
                                        'sel border-indigo-500 bg-indigo-50/80 text-indigo-950 dark:border-indigo-400 dark:bg-indigo-950/60 dark:text-indigo-100':
                                          !isChecked() && isSelected(),
                                        'border-brand-line bg-brand-surface2 text-brand-text hover:border-brand-muted/60':
                                          !isCorrectReveal() &&
                                          !isWrongPick() &&
                                          !(!isChecked() && isSelected()),
                                      },
                                    ]}
                                  >
                                    {val}
                                  </button>
                                );
                              }}
                            </For>
                          </div>
                        </Show>

                        <Show when={q().type === 'fib'}>
                          <div class="qz-fib text-base leading-loose text-brand-text my-4">
                            <span>{fibParts()[0] || ''}</span>
                            <input
                              id="fib-input"
                              type="text"
                              autocomplete="off"
                              disabled={isChecked()}
                              value={isChecked() ? savedAnswer()?.value || '' : fibDraft()}
                              placeholder="type here"
                              onInput={(e) => setFibDraft(e.currentTarget.value)}
                              onKeyDown={(e) => {
                                if (e.key === 'Enter' && canCheck()) {
                                  void handleCheckAnswer();
                                }
                              }}
                              class={[
                                'border border-b-2 border-b-brand-muted rounded-md px-3 py-1 font-mono text-sm min-w-[140px] text-center mx-1.5 outline-none transition-colors',
                                {
                                  'correct border-emerald-500 bg-emerald-50 text-emerald-950 dark:bg-emerald-950/60 dark:text-emerald-100':
                                    isChecked() && Boolean(savedAnswer()?.correct),
                                  'wrong border-rose-500 bg-rose-50 text-rose-950 dark:bg-rose-950/60 dark:text-rose-100':
                                    isChecked() && !savedAnswer()?.correct,
                                  'border-brand-line bg-brand-surface2 text-brand-text focus:border-indigo-500':
                                    !isChecked(),
                                },
                              ]}
                            />
                            <span>{fibParts().slice(1).join('___')}</span>
                          </div>
                        </Show>

                        <Show when={savedAnswer()}>
                          {(saved) => (
                            <div
                              class={[
                                'qz-fb mt-4 p-4 rounded-xl text-xs leading-relaxed flex gap-3 items-start border',
                                {
                                  'bg-emerald-50 dark:bg-emerald-950/50 border-emerald-200 dark:border-emerald-800/50 text-emerald-950 dark:text-emerald-100':
                                    saved().correct,
                                  'bg-rose-50 dark:bg-rose-950/50 border-rose-200 dark:border-rose-800/50 text-rose-950 dark:text-rose-100':
                                    !saved().correct,
                                },
                              ]}
                            >
                              <span
                                class={[
                                  'shrink-0 mt-0.5',
                                  {
                                    'text-emerald-700 dark:text-emerald-400': saved().correct,
                                    'text-rose-700 dark:text-rose-400': !saved().correct,
                                  },
                                ]}
                              >
                                <Icon name={saved().correct ? 'check' : 'left'} size={14} />
                              </span>
                              <div>
                                <b
                                  class={[
                                    'block font-bold mb-0.5',
                                    {
                                      'text-emerald-900 dark:text-emerald-200': saved().correct,
                                      'text-rose-900 dark:text-rose-200': !saved().correct,
                                    },
                                  ]}
                                >
                                  {saved().correct ? 'Correct.' : 'Not quite.'}
                                </b>
                                {q().explain || ''}
                              </div>
                            </div>
                          )}
                        </Show>

                        <div class="qz-foot flex justify-between items-center mt-6 pt-2">
                          <div class="qz-dots flex items-center gap-1.5">
                            <For each={questions()}>
                              {(_, idx) => (
                                <span
                                  class={[
                                    'w-2 h-2 rounded-full transition-colors',
                                    {
                                      'bg-brand-text': idx() === currentIndex(),
                                      'bg-emerald-500':
                                        idx() !== currentIndex() && Boolean(answers()[idx()]),
                                      'bg-brand-line':
                                        idx() !== currentIndex() && !answers()[idx()],
                                    },
                                  ]}
                                />
                              )}
                            </For>
                          </div>
                          <div class="flex items-center gap-2">
                            <button
                              type="button"
                              id="quiz-prev-btn"
                              disabled={currentIndex() === 0}
                              onClick={handlePrev}
                              class="btn inline-flex items-center justify-center px-4 py-2 rounded-lg text-xs font-semibold bg-brand-surface border border-brand-line text-brand-text hover:bg-brand-surface2 transition-colors disabled:opacity-40 disabled:cursor-not-allowed"
                            >
                              Previous
                            </button>
                            <Show
                              when={isChecked()}
                              fallback={
                                <button
                                  type="button"
                                  id="quiz-check-btn"
                                  disabled={!canCheck()}
                                  onClick={() => void handleCheckAnswer()}
                                  class="btn dark inline-flex items-center justify-center px-4 py-2 rounded-lg text-xs font-semibold bg-[#0e1a2c] dark:bg-white text-white dark:text-[#0e1a2c] hover:opacity-90 transition-opacity disabled:opacity-40 disabled:cursor-not-allowed"
                                >
                                  Check answer
                                </button>
                              }
                            >
                              <button
                                type="button"
                                id="quiz-next-btn"
                                onClick={handleNext}
                                class="btn dark inline-flex items-center justify-center px-4 py-2 rounded-lg text-xs font-semibold bg-[#0e1a2c] dark:bg-white text-white dark:text-[#0e1a2c] hover:opacity-90 transition-opacity"
                              >
                                {currentIndex() === total() - 1 ? 'Finish' : 'Next'}
                              </button>
                            </Show>
                          </div>
                        </div>
                      </div>
                    </div>
                  );
                }}
              </Show>
            </Show>
          )}
        </Show>
      </Show>
    </Shell>
  );
}
