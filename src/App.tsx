import { MotionConfig } from "framer-motion";
import { ErrorBoundary } from "react-error-boundary";
import { Provider, useSelector } from "react-redux";
import { RouterProvider, createMemoryRouter } from "react-router-dom";
import Chat from "./pages";
import { AppErrorFallback, RouteErrorFallback, captureComponentStack } from "./pages/components/ErrorFallback";
import RootWrapper from "./pages/RootWrapper";
import { Settings } from "./pages/settings/Settings";
import { selectDesktop } from "./redux/slices/desktop";
import { State, store } from "./redux/store";

export const ROUTES = {
    CHAT: "/",
    SETTINGS: "/settings",
};

const router = createMemoryRouter([
    {
        path: ROUTES.CHAT,
        element: <RootWrapper />,
        errorElement: <RouteErrorFallback />,
        children: [
            {
                path: "/index.html",
                element: <Chat />,
            },
            {
                path: ROUTES.CHAT,
                element: <Chat />,
            },
            {
                path: ROUTES.SETTINGS,
                element: <Settings />,
            },
        ],
    },
]);

/**
 * Animations follow the OS's reduced-motion setting, or the desktop's
 * Settings › Appearance › Motion when set (Reduce / Full).
 */
function Motion({ children }: { children: React.ReactNode }) {
    const motion = useSelector((state: State) => selectDesktop(state)?.prefs?.motion);
    const reducedMotion = motion === 'reduce' ? 'always' : motion === 'full' ? 'never' : 'user';
    return <MotionConfig reducedMotion={reducedMotion}>{children}</MotionConfig>;
}

function App() {
    return (
        <Provider store={store}>
            <Motion>
                <ErrorBoundary FallbackComponent={AppErrorFallback} onError={captureComponentStack}>
                    <RouterProvider router={router} />
                </ErrorBoundary>
            </Motion>
        </Provider>
    );
}

export default App
