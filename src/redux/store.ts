import { combineReducers, configureStore } from "@reduxjs/toolkit";
import { serverSlice } from "./slices/server";
import { mcpSlice } from "./slices/mcp";
import { providersSlice } from "./slices/providers";
import { jobsSlice } from "./slices/jobs";
import { logsSlice } from "./slices/logs";
import { useDispatch } from "react-redux";
import { chatSlice } from "./slices/chat";
import { desktopSlice } from "./slices/desktop";

const reducers = combineReducers({
    mcp: mcpSlice.reducer,
    server: serverSlice.reducer,
    chat: chatSlice.reducer,
    providers: providersSlice.reducer,
    jobs: jobsSlice.reducer,
    logs: logsSlice.reducer,
    desktop: desktopSlice.reducer,
});

const setupStore = () => {
    return configureStore({
        reducer: reducers,
    });
};

export const store = setupStore();

export type State = ReturnType<typeof reducers>;

export type ThunkApiType = {
  state: State;
};

export type EcaDispatch = typeof store.dispatch;

export const useEcaDispatch: () => EcaDispatch = useDispatch;
