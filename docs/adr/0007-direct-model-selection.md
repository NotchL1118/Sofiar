# Select models directly for the conversation and each Extension

Sofia uses one default model for the conversation and for Extensions that omit a model. An Extension can select its own provider, model ID and optional thinking level through a ModelRef. This lets each Extension choose a model independently. Omitting its reference explicitly delegates the choice to the conversation default.
