// The topics on the left, in three groups, each with how far it is.

import { Chip } from "../../components/ui";
import { GROUPS, topicState, type Topic } from "../../lib/topics";

export function TopicList({
  topics,
  currentId,
  onPick,
}: {
  topics: Topic[];
  currentId: string;
  onPick: (id: string) => void;
}) {
  return (
    <nav className="c topics" aria-label="Topics">
      {GROUPS.map(({ group, title }) => {
        const list = topics.filter((t) => t.group === group);
        if (!list.length) return null;
        return (
          <section key={group} aria-label={title}>
            <h2>{title}</h2>
            <ul>
              {list.map((topic) => (
                <li key={topic.id}>
                  <button
                    aria-current={topic.id === currentId ? "true" : undefined}
                    className={topic.open.length ? undefined : "muted"}
                    onClick={() => onPick(topic.id)}
                  >
                    <span className="grow">{topic.title}</span>
                    {topic.must ? <Chip tone="red">Must</Chip> : <State word={topicState(topic)} />}
                  </button>
                </li>
              ))}
            </ul>
          </section>
        );
      })}
    </nav>
  );
}

function State({ word }: { word: string }) {
  if (!word) return null;
  return <span className={`small nowrap ${word === "Done" ? "up" : "muted"}`}>{word}</span>;
}
