package org.egov.fieldwatch.ai;

import org.springframework.stereotype.Component;

/** The AI agent as the one that chooses and explains rules. */
@Component
class AgentLearningModel implements LearningModel {
    private final AgentClient agent;

    AgentLearningModel(AgentClient agent) {
        this.agent = agent;
    }

    @Override
    public boolean isOn() {
        return agent.isOn();
    }

    @Override
    public Picks pick(String brief) {
        Picks picks = agent.ask("/fieldwatch-agent/rule/v1/_suggest", brief, Picks.class);
        if (picks.rules() == null) throw new InsightModel.Unavailable("The AI agent's answer was empty", null);
        return picks;
    }
}
