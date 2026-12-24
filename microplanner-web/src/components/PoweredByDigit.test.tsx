import { fireEvent, render, screen } from "@testing-library/react";
import { expect, it } from "vitest";
import { PoweredByDigit } from "./PoweredByDigit";

it("shows DIGIT's footer image, linked to DIGIT, and the words if the image can't load", () => {
  render(<PoweredByDigit />);
  const link = screen.getByRole("link", { name: "Powered by DIGIT" });
  expect(link).toHaveAttribute("href", "https://www.digit.org/");
  expect(link).toHaveAttribute("rel", "noopener noreferrer");
  const image = screen.getByAltText("Powered by DIGIT");
  expect(image).toHaveAttribute("src", "https://egov-uat-assets.s3.ap-south-1.amazonaws.com/digit-footer.png");
  fireEvent.error(image);
  expect(screen.queryByAltText("Powered by DIGIT")).not.toBeInTheDocument();
  expect(link).toHaveTextContent("Powered by DIGIT");
});
